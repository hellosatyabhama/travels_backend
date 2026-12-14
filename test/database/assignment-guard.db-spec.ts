import { DataSource, EntityManager } from 'typeorm';
import { createTestDataSource } from './support/test-db';
import { dbError, inTx, q } from './support/helpers';
import { DbFactory } from '../../src/database/factories/db-factory';

const H = 3_600_000;
const at = (h: number) => new Date(Date.now() + h * H).toISOString();
const NOT_ELIGIBLE_PARTNER = /partner that is not operationally eligible/;
const MISSING_DOC = /lacks a valid approved document: (\w+)/;

/**
 * Phase 11.11: the booking_assignments guard (fn_check_assignment_eligibility) and the shared evaluation functions it uses
 * (fn_vehicle_effective_requirements / fn_vehicle_blocking_gaps / fn_vehicle_assignment_blockers). Every test runs in a rolled-back
 * transaction against the real schema; fixtures are fictional.
 */
describe('assignment guard: effective document policies, partner eligibility, category eligibility (Phase 11.11, D-19)', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  async function partner(m: EntityManager, f: DbFactory, st: { approval: string; operational: string }): Promise<string> {
    const staff = await f.staff();
    const approved = st.approval === 'approved' || st.approval === 'suspended';
    const r = await q(m, `INSERT INTO fleet_partners (partner_type, legal_name, contact_name, contact_phone, approval_status, operational_status, approved_by, approved_at)
       VALUES ('business', $1, 'Contact Person', '+919876543210', $2, $3, $4, $5) RETURNING id`,
      [`Fictional Fleet ${Math.random().toString(36).slice(2, 8)}`, st.approval, st.operational, approved ? staff : null, approved ? new Date().toISOString() : null]);
    return r[0].id;
  }

  /** A vehicle with every baseline document approved, optionally owned by a partner. */
  async function readyVehicle(f: DbFactory, partnerId: string | null = null, categoryId?: string): Promise<string> {
    const v = await f.vehicle({ partnerId, categoryId });
    await f.approveRequiredDocuments({ vehicleId: v });
    return v;
  }

  /** A fully compliant driver, platform-owned unless a partner is given (a driver is only paired with a vehicle of the same owner). */
  async function readyDriver(f: DbFactory, partnerId: string | null = null): Promise<string> {
    const d = await f.driver({ partnerId });
    await f.approveRequiredDocuments({ driverId: d.driverId });
    return d.driverId;
  }

  /** Inserts a document of `code` for the vehicle in the given review state (approved ones are clean-scanned by the factory). */
  async function doc(m: EntityManager, f: DbFactory, vehicleId: string, code: string, status: 'approved' | 'uploaded' | 'rejected', expires = 400): Promise<string> {
    const type = (await q(m, `SELECT id FROM document_types WHERE code = $1`, [code]))[0].id;
    const reviewer = await f.staff();
    const file = await f.cleanDocumentFile('vehicle_document');
    if (status === 'uploaded') {
      const pending = (await q(m, `INSERT INTO stored_files (storage_provider, storage_key, original_filename, mime_type, size_bytes, sha256, category, scan_status)
        VALUES ('local', $1, 'x.pdf', 'application/pdf', 5, $2, 'vehicle_document', 'pending') RETURNING id`, [`documents/${Math.random().toString(36).slice(2)}.pdf`, Math.random().toString(16).slice(2).padEnd(64, '0')]))[0].id;
      return (await q(m, `INSERT INTO vehicle_documents (vehicle_id, document_type_id, file_id, status, expires_on) VALUES ($1,$2,$3,'uploaded', CURRENT_DATE + $4::int) RETURNING id`, [vehicleId, type, pending, expires]))[0].id;
    }
    if (status === 'rejected') {
      return (await q(m, `INSERT INTO vehicle_documents (vehicle_id, document_type_id, file_id, status, expires_on, reviewed_by, reviewed_at, rejection_reason) VALUES ($1,$2,$3,'rejected', CURRENT_DATE + $4::int, $5, now(), 'Illegible') RETURNING id`, [vehicleId, type, file, expires, reviewer]))[0].id;
    }
    return (await q(m, `INSERT INTO vehicle_documents (vehicle_id, document_type_id, file_id, status, expires_on, reviewed_by, reviewed_at) VALUES ($1,$2,$3,'approved', CURRENT_DATE + $4::int, $5, now()) RETURNING id`, [vehicleId, type, file, expires, reviewer]))[0].id;
  }

  async function policy(m: EntityManager, f: DbFactory, code: string, requirement: 'required' | 'optional', scope: { classCode?: string; categoryId?: string; stateId?: string; cityId?: string } = {}, status = 'active'): Promise<string> {
    const staff = await f.staff();
    const r = await q(m, `INSERT INTO vehicle_document_policies (document_type_id, vehicle_class, vehicle_category_id, state_id, city_id, requirement, status, approved_by, approved_at, source_reference)
      VALUES ((SELECT id FROM document_types WHERE code = $1), $2, $3, $4, $5, $6, $7, $8, $9, 'TEST-FIXTURE-ONLY') RETURNING id`,
      [code, scope.classCode ?? null, scope.categoryId ?? null, scope.stateId ?? null, scope.cityId ?? null, requirement, status, status === 'active' ? staff : null, status === 'active' ? new Date().toISOString() : null]);
    return r[0].id;
  }

  async function assign(m: EntityManager, f: DbFactory, driver: string, vehicle: string, s = 10, e = 20): Promise<string> {
    const booking = (await f.bookingChain()).bookingId;
    const staff = await f.staff();
    return (await q(m, `INSERT INTO booking_assignments (booking_id, driver_id, vehicle_id, assigned_by, starts_at, ends_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [booking, driver, vehicle, staff, at(s), at(e)]))[0].id;
  }

  const gaps = async (m: EntityManager, v: string) => (await q(m, `SELECT fn_vehicle_blocking_gaps($1, CURRENT_DATE + 1, CURRENT_DATE) AS g`, [v]))[0].g as string[];
  const blockers = async (m: EntityManager, v: string) => (await q(m, `SELECT fn_vehicle_assignment_blockers($1, CURRENT_DATE + 1, CURRENT_DATE) AS b`, [v]))[0].b as string[];

  describe('baseline and policy enforcement', () => {
    it('blocks a missing baseline document and permits a fully approved vehicle', () => inTx(ds, async (m, f) => {
      const d = await readyDriver(f);
      const v = await f.vehicle();
      await dbError(m, () => assign(m, f, d, v), MISSING_DOC);
      await f.approveRequiredDocuments({ vehicleId: v });
      await expect(assign(m, f, d, v)).resolves.toBeDefined();
    }));

    it('an active policy that RELAXES a baseline requirement is respected; a retired or draft one is not', () => inTx(ds, async (m, f) => {
      const d = await readyDriver(f);
      const v = await f.vehicle();
      await f.approveRequiredDocuments({ vehicleId: v });
      await q(m, `DELETE FROM vehicle_documents WHERE vehicle_id = $1 AND document_type_id = (SELECT id FROM document_types WHERE code = 'VEHICLE_FITNESS')`, [v]);
      await dbError(m, () => assign(m, f, d, v), /VEHICLE_FITNESS/);
      await policy(m, f, 'VEHICLE_FITNESS', 'optional', {}, 'draft');
      await dbError(m, () => assign(m, f, d, v), /VEHICLE_FITNESS/); // a draft is inert
      const pid = await policy(m, f, 'VEHICLE_FITNESS', 'optional');
      expect(await gaps(m, v)).toEqual([]);
      await expect(assign(m, f, d, v, 10, 20)).resolves.toBeDefined(); // relaxed
      await q(m, `UPDATE vehicle_document_policies SET status = 'retired' WHERE id = $1`, [pid]);
      expect(await gaps(m, v)).toEqual(['VEHICLE_FITNESS']); // baseline fallback
      const d2 = await readyDriver(f);
      await dbError(m, () => assign(m, f, d2, v, 30, 40), /VEHICLE_FITNESS/);
    }));

    it('an active policy that ADDS a requirement is enforced (the baseline alone would pass)', () => inTx(ds, async (m, f) => {
      const d = await readyDriver(f);
      const v = await readyVehicle(f);
      await expect(assign(m, f, d, v, 10, 20)).resolves.toBeDefined(); // baseline passes
      await policy(m, f, 'VEHICLE_PERMIT', 'required');
      const d2 = await readyDriver(f);
      await dbError(m, () => assign(m, f, d2, v, 30, 40), /VEHICLE_PERMIT/);
      await doc(m, f, v, 'VEHICLE_PERMIT', 'approved');
      await expect(assign(m, f, d2, v, 30, 40)).resolves.toBeDefined();
    }));

    it('precedence is deterministic: category beats class beats city beats state; unrelated scopes are ignored', () => inTx(ds, async (m, f) => {
      const v = await readyVehicle(f);
      const sedanOrWhatever = (await q(m, `SELECT c.id, c.vehicle_class FROM vehicles v JOIN vehicle_categories c ON c.id = v.vehicle_category_id WHERE v.id = $1`, [v]))[0];
      const area = await f.serviceArea();
      await q(m, `UPDATE vehicles SET service_area_id = $2 WHERE id = $1`, [v, area]);
      const geo = (await q(m, `SELECT ci.id AS city, ci.state_id AS state FROM service_areas sa JOIN cities ci ON ci.id = sa.city_id WHERE sa.id = $1`, [area]))[0];
      const reqOf = async () => (await q(m, `SELECT requirement, policy_id FROM fn_vehicle_effective_requirements($1, CURRENT_DATE) WHERE code = 'VEHICLE_PERMIT'`, [v]))[0];
      expect(await reqOf()).toMatchObject({ requirement: 'optional', policy_id: null });
      const st = await policy(m, f, 'VEHICLE_PERMIT', 'required', { stateId: geo.state });
      expect(await reqOf()).toMatchObject({ requirement: 'required', policy_id: st });
      const city = await policy(m, f, 'VEHICLE_PERMIT', 'optional', { cityId: geo.city });
      expect(await reqOf()).toMatchObject({ requirement: 'optional', policy_id: city }); // city > state
      const cls = await policy(m, f, 'VEHICLE_PERMIT', 'required', { classCode: sedanOrWhatever.vehicle_class });
      expect(await reqOf()).toMatchObject({ requirement: 'required', policy_id: cls }); // class > city
      const cat = await policy(m, f, 'VEHICLE_PERMIT', 'optional', { categoryId: sedanOrWhatever.id });
      expect(await reqOf()).toMatchObject({ requirement: 'optional', policy_id: cat }); // category > class
      const otherState = (await q(m, `INSERT INTO states (country_id, name) VALUES ((SELECT id FROM countries WHERE iso2 = 'IN'), $1) RETURNING id`, [`Other ${Math.random().toString(36).slice(2, 8)}`]))[0].id;
      await q(m, `UPDATE vehicle_document_policies SET status = 'retired' WHERE id = ANY($1)`, [[cat, cls, city, st]]);
      await policy(m, f, 'VEHICLE_PERMIT', 'required', { stateId: otherState });
      expect(await reqOf()).toMatchObject({ requirement: 'optional', policy_id: null }); // jurisdiction does not match: baseline
    }));

    it('refuses ambiguous configuration: two active policies of one scope cannot overlap; non-overlapping dates are fine and date-bounded', () => inTx(ds, async (m, f) => {
      await policy(m, f, 'VEHICLE_PERMIT', 'required', { classCode: 'sedan' });
      await dbError(m, () => policy(m, f, 'VEHICLE_PERMIT', 'optional', { classCode: 'sedan' }), /ex_vehicle_document_policies_one_active_per_scope_period/);
      const staff = await f.staff();
      await q(m, `UPDATE vehicle_document_policies SET effective_from = CURRENT_DATE - 10, effective_until = CURRENT_DATE - 1 WHERE document_type_id = (SELECT id FROM document_types WHERE code='VEHICLE_PERMIT')`);
      await expect(q(m, `INSERT INTO vehicle_document_policies (document_type_id, vehicle_class, requirement, status, effective_from, approved_by, approved_at)
        VALUES ((SELECT id FROM document_types WHERE code='VEHICLE_PERMIT'), 'sedan', 'optional', 'active', CURRENT_DATE, $1, now())`, [staff])).resolves.toBeDefined();
    }));

    it('rejects expired, rejected, unscanned and superseded documents; the trip END date decides expiry', () => inTx(ds, async (m, f) => {
      const d = await readyDriver(f);
      const v = await f.vehicle();
      await f.approveRequiredDocuments({ vehicleId: v });
      for (const code of ['VEHICLE_REGISTRATION', 'VEHICLE_INSURANCE', 'VEHICLE_FITNESS']) {
        const keep = (await q(m, `SELECT vd.id FROM vehicle_documents vd JOIN document_types dt ON dt.id = vd.document_type_id WHERE vd.vehicle_id = $1 AND dt.code = $2`, [v, code]))[0].id;
        await q(m, `UPDATE vehicle_documents SET status = 'superseded' WHERE id = $1`, [keep]); // superseded never counts
        await dbError(m, () => assign(m, f, d, v), new RegExp(code));
        await doc(m, f, v, code, 'rejected');
        await dbError(m, () => assign(m, f, d, v), new RegExp(code));
        await doc(m, f, v, code, 'uploaded'); // pending scan: quarantined
        await dbError(m, () => assign(m, f, d, v), new RegExp(code));
        await doc(m, f, v, code, 'approved', 3); // valid for 3 days only
        await dbError(m, () => assign(m, f, d, v, 24 * 5, 24 * 5 + 5), new RegExp(code)); // trip ends after expiry
        await expect(assign(m, f, d, v, 10, 20)).resolves.toBeDefined(); // trip ends before expiry
        await q(m, `UPDATE booking_assignments SET status = 'withdrawn' WHERE vehicle_id = $1`, [v]);
        await q(m, `UPDATE vehicle_documents SET status = 'superseded' WHERE vehicle_id = $1 AND status = 'approved' AND document_type_id = (SELECT id FROM document_types WHERE code = $2)`, [v, code]);
        await doc(m, f, v, code, 'approved');
      }
    }));
  });

  describe('D-19: partner operational eligibility', () => {
    const cases: [string, { approval: string; operational: string }, boolean][] = [
      ['pending', { approval: 'pending', operational: 'inactive' }, false],
      ['approved but not yet activated', { approval: 'approved', operational: 'inactive' }, false],
      ['approved and active', { approval: 'approved', operational: 'active' }, true],
      ['suspended', { approval: 'suspended', operational: 'suspended' }, false],
      ['rejected', { approval: 'rejected', operational: 'inactive' }, false],
    ];
    it.each(cases)('%s partner', (_name, st, allowed) => inTx(ds, async (m, f) => {
      const p = await partner(m, f, st);
      const v = await readyVehicle(f, p);
      const d = await readyDriver(f, p);
      if (allowed) { await expect(assign(m, f, d, v)).resolves.toBeDefined(); expect(await blockers(m, v)).toEqual([]); }
      else { await dbError(m, () => assign(m, f, d, v), NOT_ELIGIBLE_PARTNER); expect(await blockers(m, v)).toContain('PARTNER_NOT_OPERATIONAL'); }
    }));

    it('deactivation and suspension block new assignments; reinstatement alone does not restore them (activation is a separate step)', () => inTx(ds, async (m, f) => {
      const p = await partner(m, f, { approval: 'approved', operational: 'active' });
      const v = await readyVehicle(f, p);
      const d = await readyDriver(f, p);
      await expect(assign(m, f, d, v, 10, 20)).resolves.toBeDefined();
      await q(m, `UPDATE fleet_partners SET operational_status = 'inactive' WHERE id = $1`, [p]);
      await dbError(m, () => assign(m, f, d, v, 30, 40), NOT_ELIGIBLE_PARTNER);
      await q(m, `UPDATE fleet_partners SET operational_status = 'active' WHERE id = $1`, [p]);
      await q(m, `UPDATE fleet_partners SET approval_status = 'suspended', operational_status = 'suspended' WHERE id = $1`, [p]);
      await dbError(m, () => assign(m, f, d, v, 30, 40), NOT_ELIGIBLE_PARTNER);
      await q(m, `UPDATE fleet_partners SET approval_status = 'approved', operational_status = 'inactive' WHERE id = $1`, [p]); // reinstate
      await dbError(m, () => assign(m, f, d, v, 30, 40), NOT_ELIGIBLE_PARTNER);
      await q(m, `UPDATE fleet_partners SET operational_status = 'active' WHERE id = $1`, [p]); // activate: full revalidation passes
      await expect(assign(m, f, d, v, 30, 40)).resolves.toBeDefined();
    }));

    it('a soft-deleted partner is not eligible; platform-owned vehicles have no partner condition', () => inTx(ds, async (m, f) => {
      const p = await partner(m, f, { approval: 'approved', operational: 'active' });
      const v = await readyVehicle(f, p);
      const own = await readyVehicle(f, null);
      const d = await readyDriver(f);
      await expect(assign(m, f, d, own)).resolves.toBeDefined();
      await q(m, `UPDATE fleet_partners SET deleted_at = now() WHERE id = $1`, [p]);
      await dbError(m, () => assign(m, f, d, v, 30, 40), NOT_ELIGIBLE_PARTNER);
    }));
  });

  describe('assignment integrity and bypass paths', () => {
    it('blocks an inactive vehicle, a commercially restricted category and out-of-range seating', () => inTx(ds, async (m, f) => {
      const d = await readyDriver(f);
      const v = await readyVehicle(f);
      await q(m, `UPDATE vehicles SET status = 'maintenance' WHERE id = $1`, [v]);
      await dbError(m, () => assign(m, f, d, v), /is not active/);
      await q(m, `UPDATE vehicles SET status = 'active' WHERE id = $1`, [v]);
      const cat = (await q(m, `SELECT vehicle_category_id AS c FROM vehicles WHERE id = $1`, [v]))[0].c;
      await q(m, `UPDATE vehicle_categories SET operating_eligibility = 'compliance_pending' WHERE id = $1`, [cat]);
      await dbError(m, () => assign(m, f, d, v), /category is not commercially eligible/);
      expect(await blockers(m, v)).toContain('CATEGORY_COMPLIANCE_PENDING');
      // the catalogue status (draft/active/inactive) is NOT an assignment condition: an existing booking of a hidden category stays fulfillable
      await q(m, `UPDATE vehicle_categories SET operating_eligibility = 'eligible', status = 'inactive' WHERE id = $1`, [cat]);
      expect(await blockers(m, v)).toEqual([]);
      await q(m, `ALTER TABLE vehicles DISABLE TRIGGER USER`);
      await q(m, `UPDATE vehicles SET seating_capacity = 15 WHERE id = $1`, [v]);
      await q(m, `ALTER TABLE vehicles ENABLE TRIGGER USER`);
      await dbError(m, () => assign(m, f, d, v), /seating capacity is outside its category range/);
    }));

    it('preserves the driver checks and the overlap protections', () => inTx(ds, async (m, f) => {
      const v = await readyVehicle(f);
      const ineligible = (await f.driver({ eligible: false })).driverId;
      await dbError(m, () => assign(m, f, ineligible, v), /driver .* is not operationally eligible/);
      const noDocs = (await f.driver()).driverId;
      await dbError(m, () => assign(m, f, noDocs, v), /driver .* lacks a valid approved document/);
      const d = await readyDriver(f);
      await assign(m, f, d, v, 10, 20);
      const v2 = await readyVehicle(f);
      await dbError(m, () => assign(m, f, d, v2, 15, 25), /ex_booking_assignments_driver_no_overlap/);
    }));

    it('cannot be bypassed by UPDATE: reviving a closed assignment, reassigning to an ineligible vehicle, or switching drivers', () => inTx(ds, async (m, f) => {
      const p = await partner(m, f, { approval: 'suspended', operational: 'suspended' });
      const bad = await readyVehicle(f, p);
      const good = await readyVehicle(f);
      const d = await readyDriver(f);
      const a = await assign(m, f, d, good, 10, 20);
      await dbError(m, () => q(m, `UPDATE booking_assignments SET vehicle_id = $2 WHERE id = $1`, [a, bad]), NOT_ELIGIBLE_PARTNER); // reassignment
      await q(m, `UPDATE booking_assignments SET status = 'withdrawn' WHERE id = $1`, [a]);
      await q(m, `UPDATE booking_assignments SET vehicle_id = $2 WHERE id = $1`, [a, bad]); // closed rows are history: not re-validated
      await dbError(m, () => q(m, `UPDATE booking_assignments SET status = 'offered' WHERE id = $1`, [a]), NOT_ELIGIBLE_PARTNER); // reviving it is a new assignment
      const ineligible = (await f.driver({ eligible: false })).driverId;
      const b = await assign(m, f, d, good, 30, 40);
      await dbError(m, () => q(m, `UPDATE booking_assignments SET driver_id = $2 WHERE id = $1`, [b, ineligible]), /not operationally eligible/);
    }));

    it('existing commitments are untouched by later eligibility changes; only NEW assignments and confirmations are re-checked', () => inTx(ds, async (m, f) => {
      const p = await partner(m, f, { approval: 'approved', operational: 'active' });
      const v = await readyVehicle(f, p);
      const d = await readyDriver(f, p);
      const live = await assign(m, f, d, v, 10, 20);
      const before = (await q(m, `SELECT * FROM booking_assignments WHERE id = $1`, [live]))[0];
      // everything goes wrong after the commitment exists
      await q(m, `UPDATE fleet_partners SET approval_status = 'suspended', operational_status = 'suspended' WHERE id = $1`, [p]);
      await q(m, `UPDATE vehicle_documents SET status = 'superseded' WHERE vehicle_id = $1`, [v]);
      await q(m, `UPDATE vehicles SET status = 'suspended' WHERE id = $1`, [v]);
      const after = (await q(m, `SELECT * FROM booking_assignments WHERE id = $1`, [live]))[0];
      expect(after).toEqual(before); // nothing cancelled, deleted or rewritten
      await expect(q(m, `UPDATE booking_assignments SET status = 'offered' WHERE id = $1`, [live])).resolves.toBeDefined(); // unchanged re-save: not a new assignment
      await dbError(m, () => q(m, `UPDATE booking_assignments SET status = 'accepted', responded_at = now() WHERE id = $1`, [live]), /partner that is not operationally eligible|is not active/); // confirmation is a new commitment
      await expect(q(m, `UPDATE booking_assignments SET status = 'withdrawn' WHERE id = $1`, [live])).resolves.toBeDefined(); // closing is always possible
      expect((await q(m, `SELECT count(*)::int AS n FROM booking_assignments WHERE id = $1`, [live]))[0].n).toBe(1);
      expect(await blockers(m, v)).toEqual(expect.arrayContaining(['VEHICLE_NOT_ACTIVE', 'PARTNER_NOT_OPERATIONAL', 'DOCUMENTS_NONCOMPLIANT'])); // reportable
    }));

    it('error messages carry codes only: no document numbers, file names or paths', () => inTx(ds, async (m, f) => {
      const d = await readyDriver(f);
      const v = await f.vehicle();
      await q(m, `UPDATE vehicles SET registration_number = 'KA01ZZ9999' WHERE id = $1`, [v]);
      let msg = '';
      await dbError(m, async () => { try { await assign(m, f, d, v); } catch (e) { msg = (e as Error).message; throw e; } }, MISSING_DOC);
      expect(msg).not.toMatch(/KA01ZZ9999|storage|\.pdf|documents\//);
    }));
  });

  describe('shared evaluation functions', () => {
    it('are stable, side-effect free and pin their search_path', async () => {
      const r = await ds.query(`SELECT proname, provolatile, proconfig FROM pg_proc WHERE proname IN ('fn_vehicle_effective_requirements','fn_vehicle_document_valid','fn_vehicle_blocking_gaps','fn_vehicle_assignment_blockers') ORDER BY proname`);
      expect(r).toHaveLength(4);
      for (const x of r) { expect(x.provolatile).toBe('s'); expect(x.proconfig.join()).toContain('search_path'); }
    });
    it('return a not-found blocker for an unknown vehicle and no requirements', async () => {
      const id = '00000000-0000-4000-8000-000000000001';
      expect((await ds.query(`SELECT fn_vehicle_assignment_blockers($1, CURRENT_DATE, CURRENT_DATE) AS b`, [id]))[0].b).toEqual(['VEHICLE_NOT_FOUND']);
      expect(await ds.query(`SELECT * FROM fn_vehicle_effective_requirements($1, CURRENT_DATE)`, [id])).toEqual([]);
    });
  });
});
