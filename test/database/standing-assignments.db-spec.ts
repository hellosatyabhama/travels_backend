import { DataSource, EntityManager } from 'typeorm';
import { createTestDataSource } from './support/test-db';
import { dbError, inTx, q } from './support/helpers';
import { DbFactory } from '../../src/database/factories/db-factory';

const H = 3_600_000;
const at = (h: number) => new Date(Date.now() + h * H).toISOString();

/**
 * Phase 11.18: standing driver-vehicle assignments, the shared pair evaluation (fn_assignment_pair_blockers), same-owner protection,
 * D-30 licence-class compatibility (fail closed, nothing seeded), D-41 catalogue-status rules and default-vehicle synchronisation.
 * Every test runs in a rolled-back transaction against the real schema; fixtures are fictional.
 */
describe('standing assignments and the pair guard (Phase 11.18)', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  async function partner(m: EntityManager, f: DbFactory, op = 'active', approval = 'approved'): Promise<string> {
    const staff = await f.staff();
    return (await q(m, `INSERT INTO fleet_partners (partner_type, legal_name, contact_name, contact_phone, approval_status, operational_status, approved_by, approved_at)
       VALUES ('business', $1, 'Contact Person', '+919876543210', $2, $3, $4, now()) RETURNING id`, [`Fictional Fleet ${Math.random().toString(36).slice(2, 8)}`, approval, op, staff]))[0].id;
  }
  async function vehicle(f: DbFactory, partnerId: string | null = null, categoryId?: string): Promise<string> {
    const v = await f.vehicle({ partnerId, categoryId }); await f.approveRequiredDocuments({ vehicleId: v }); return v;
  }
  async function driver(f: DbFactory, o: Parameters<DbFactory['driver']>[0] = {}): Promise<string> {
    const d = await f.driver(o); await f.approveRequiredDocuments({ driverId: d.driverId }); return d.driverId;
  }
  const standing = async (m: EntityManager, f: DbFactory, d: string, v: string, startsH = -1, endsH: number | null = null) =>
    (await q(m, `INSERT INTO driver_vehicle_assignments (driver_id, vehicle_id, starts_at, ends_at, assigned_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [d, v, at(startsH), endsH === null ? null : at(endsH), await f.staff()]))[0].id as string;
  const booked = async (m: EntityManager, f: DbFactory, d: string, v: string, bookingId?: string) =>
    (await q(m, `INSERT INTO booking_assignments (booking_id, driver_id, vehicle_id, assigned_by, starts_at, ends_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [bookingId ?? (await f.bookingChain()).bookingId, d, v, await f.staff(), at(10), at(20)]))[0].id as string;
  const pair = async (m: EntityManager, d: string, v: string) => (await q(m, `SELECT fn_assignment_pair_blockers($1, $2, CURRENT_DATE + 1, CURRENT_DATE) AS b`, [d, v]))[0].b as string[];

  describe('same-owner rule', () => {
    it('allows a platform-owned pair and a same-partner pair, in both assignment tables', () => inTx(ds, async (m, f) => {
      const p = await partner(m, f);
      expect(await pair(m, await driver(f), await vehicle(f))).toEqual([]);
      const d = await driver(f, { partnerId: p }); const v = await vehicle(f, p);
      expect(await pair(m, d, v)).toEqual([]);
      await expect(standing(m, f, d, v)).resolves.toBeDefined();
      const d2 = await driver(f, { partnerId: p }); const v2 = await vehicle(f, p);
      await expect(booked(m, f, d2, v2)).resolves.toBeDefined();
    }));

    it('refuses every mixed or cross-partner combination', () => inTx(ds, async (m, f) => {
      const a = await partner(m, f); const b = await partner(m, f);
      const dA = await driver(f, { partnerId: a }); const vA = await vehicle(f, a); const vB = await vehicle(f, b);
      const dPlatform = await driver(f); const vPlatform = await vehicle(f);
      for (const [d, v] of [[dA, vB], [dPlatform, vA], [dA, vPlatform]] as const) {
        expect(await pair(m, d, v)).toContain('PARTNER_MISMATCH');
        await dbError(m, () => standing(m, f, d, v), /assignment refused: .*PARTNER_MISMATCH/);
        await dbError(m, () => booked(m, f, d, v), /do not belong to the same fleet partner/);
      }
    }));

    it('cannot be bypassed by re-pointing an existing assignment (UPDATE) to a vehicle of another owner', () => inTx(ds, async (m, f) => {
      const a = await partner(m, f);
      const d = await driver(f); const own = await vehicle(f); const other = await vehicle(f, a);
      const s = await standing(m, f, d, own);
      await dbError(m, () => q(m, `UPDATE driver_vehicle_assignments SET vehicle_id = $2 WHERE id = $1`, [s, other]), /PARTNER_MISMATCH/);
      const b = await booked(m, f, d, own);
      await dbError(m, () => q(m, `UPDATE booking_assignments SET vehicle_id = $2 WHERE id = $1`, [b, other]), /same fleet partner|partner that is not/);
    }));
  });

  describe('D-30 licence-class compatibility (fail closed, nothing seeded)', () => {
    it('ships no rule: a driver with a licence class and no approved rule is incompatible', () => inTx(ds, async (m, f) => {
      expect(Number((await q(m, `SELECT count(*) AS n FROM licence_vehicle_class_rules WHERE source_reference IS DISTINCT FROM 'test data'`))[0].n)).toBe(0);
    }));

    it('refuses a pair without an active, in-effect rule, in both tables', () => inTx(ds, async (m, f) => {
      const d = await driver(f, { licenceClass: 'NORULE_CLASS' }); const v = await vehicle(f);
      expect(await pair(m, d, v)).toContain('LICENCE_CLASS_INCOMPATIBLE');
      await dbError(m, () => standing(m, f, d, v), /LICENCE_CLASS_INCOMPATIBLE/);
      await dbError(m, () => booked(m, f, d, v), /no approved licence-class rule/);
    }));

    it('refuses a driver without any licence class', () => inTx(ds, async (m, f) => {
      const d = await driver(f, { licenceClass: null }); const v = await vehicle(f);
      expect(await pair(m, d, v)).toContain('LICENCE_CLASS_INCOMPATIBLE');
    }));

    it('only an ACTIVE rule for the right vehicle class counts: draft, retired, expired and other-class rules do not', () => inTx(ds, async (m, f) => {
      const staff = await f.staff();
      const d = await driver(f, { licenceClass: 'CLS_X' }); const v = await vehicle(f); // SEATER_4 category: vehicle class is read from the category
      const vc = (await q(m, `SELECT c.vehicle_class AS c FROM vehicles ve JOIN vehicle_categories c ON c.id = ve.vehicle_category_id WHERE ve.id = $1`, [v]))[0].c as string;
      const rule = (status: string, cls: string, from = 'CURRENT_DATE - 10', until = 'NULL') => q(m,
        `INSERT INTO licence_vehicle_class_rules (licence_class, vehicle_class, status, effective_from, effective_until, approved_by, approved_at)
         VALUES ('CLS_X', $1, $2, ${from}, ${until}, ${status === 'active' ? '$3' : 'NULL'}, ${status === 'active' ? 'now()' : 'NULL'}) RETURNING id`, status === 'active' ? [cls, status, staff] : [cls, status]);
      await rule('draft', vc); expect(await pair(m, d, v)).toContain('LICENCE_CLASS_INCOMPATIBLE');
      await rule('retired', vc); expect(await pair(m, d, v)).toContain('LICENCE_CLASS_INCOMPATIBLE');
      await rule('active', vc === 'sedan' ? 'suv' : 'sedan'); expect(await pair(m, d, v)).toContain('LICENCE_CLASS_INCOMPATIBLE');
      await rule('active', vc, 'CURRENT_DATE - 30', 'CURRENT_DATE - 20'); expect(await pair(m, d, v)).toContain('LICENCE_CLASS_INCOMPATIBLE');
      await rule('active', vc);
      expect(await pair(m, d, v)).toEqual([]);
      await expect(standing(m, f, d, v)).resolves.toBeDefined();
    }));

    it('matches the licence class case-insensitively and with surrounding spaces (the profile text is normalised, not trusted)', () => inTx(ds, async (m, f) => {
      const d = await driver(f); const v = await vehicle(f);
      await q(m, `UPDATE driver_profiles SET licence_class = '  testclass ' WHERE id = $1`, [d]);
      expect(await pair(m, d, v)).toEqual([]);
    }));

    it('prevents ambiguous rules (one active rule per pair and period) and unapproved activation', () => inTx(ds, async (m, f) => {
      const staff = await f.staff();
      const ins = (from: string, until: string) => q(m, `INSERT INTO licence_vehicle_class_rules (licence_class, vehicle_class, status, effective_from, effective_until, approved_by, approved_at) VALUES ('AMB', 'sedan', 'active', ${from}, ${until}, $1, now())`, [staff]);
      await ins('CURRENT_DATE', 'NULL');
      await dbError(m, () => ins('CURRENT_DATE + 5', 'NULL'), /ex_licence_vehicle_class_rules_one_active_per_pair_period|conflicting key/);
      await dbError(m, () => q(m, `INSERT INTO licence_vehicle_class_rules (licence_class, vehicle_class, status) VALUES ('NOAPP', 'sedan', 'active')`), /active_requires_approval/);
      await dbError(m, () => q(m, `INSERT INTO licence_vehicle_class_rules (licence_class, vehicle_class) VALUES ('lower case', 'sedan')`), /normalised_class/);
    }));
  });

  describe('standing assignments', () => {
    it('evaluates the facts, not the stored eligibility flag', () => inTx(ds, async (m, f) => {
      const v = await vehicle(f);
      const d = await driver(f);
      await q(m, `UPDATE driver_profiles SET approval_status = 'suspended', eligibility_status = 'ineligible' WHERE id = $1`, [d]);
      await dbError(m, () => standing(m, f, d, v), /DRIVER_NOT_APPROVED/);
      const stale = await driver(f); // flag says eligible but the facts say otherwise: its documents are gone
      await q(m, `UPDATE driver_documents SET status = 'superseded' WHERE driver_id = $1`, [stale]);
      expect((await q(m, `SELECT eligibility_status AS s FROM driver_profiles WHERE id = $1`, [stale]))[0].s).toBe('eligible');
      await dbError(m, () => standing(m, f, stale, v), /DOCUMENTS_NONCOMPLIANT/);
    }));

    it('refuses an ineligible vehicle, partner or category and a draft/inactive category', () => inTx(ds, async (m, f) => {
      const d = await driver(f);
      const idle = await vehicle(f); await q(m, `UPDATE vehicles SET status = 'maintenance' WHERE id = $1`, [idle]);
      await dbError(m, () => standing(m, f, d, idle), /VEHICLE_NOT_ACTIVE/);
      const p = await partner(m, f, 'suspended', 'suspended');
      const dp = await driver(f, { partnerId: p }); // driver of a suspended partner is itself blocked
      const vp = await vehicle(f, p);
      await dbError(m, () => standing(m, f, dp, vp), /PARTNER_NOT_OPERATIONAL/);
      const draft = await f.category('SEATER_6', { activate: false });
      const vd = await vehicle(f, null, draft);
      await dbError(m, () => standing(m, f, d, vd), /CATEGORY_NOT_ACTIVE/);
      await q(m, `UPDATE vehicle_categories SET status = 'inactive' WHERE id = $1`, [draft]);
      await dbError(m, () => standing(m, f, d, vd), /CATEGORY_NOT_ACTIVE/);
    }));

    it('allows one active assignment per driver and per vehicle at a time (conflicts surface as exclusion violations)', () => inTx(ds, async (m, f) => {
      const d = await driver(f); const v = await vehicle(f); const v2 = await vehicle(f); const d2 = await driver(f);
      await standing(m, f, d, v);
      await dbError(m, () => standing(m, f, d, v2), /ex_driver_vehicle_assignments_driver_no_overlap|conflicting key/);
      await dbError(m, () => standing(m, f, d2, v), /ex_driver_vehicle_assignments_vehicle_no_overlap|conflicting key/);
    }));

    it('keeps default_vehicle_id in step with the current assignment, and clears it when the assignment ends', () => inTx(ds, async (m, f) => {
      const d = await driver(f); const v = await vehicle(f); const v2 = await vehicle(f);
      const def = async () => (await q(m, `SELECT default_vehicle_id AS v FROM driver_profiles WHERE id = $1`, [d]))[0].v as string | null;
      expect(await def()).toBeNull();
      const s = await standing(m, f, d, v);
      expect(await def()).toBe(v);
      await q(m, `UPDATE driver_vehicle_assignments SET status = 'ended', ends_at = now() WHERE id = $1`, [s]);
      expect(await def()).toBeNull();
      await standing(m, f, d, v2);
      expect(await def()).toBe(v2);
    }));

    it('never blocks ending an assignment, even when its driver or vehicle has since become ineligible', () => inTx(ds, async (m, f) => {
      const d = await driver(f); const v = await vehicle(f);
      const s = await standing(m, f, d, v);
      await q(m, `UPDATE driver_profiles SET approval_status = 'suspended', eligibility_status = 'ineligible' WHERE id = $1`, [d]);
      await q(m, `UPDATE vehicles SET status = 'suspended' WHERE id = $1`, [v]);
      await q(m, `UPDATE driver_vehicle_assignments SET ends_at = now() + interval '1 hour' WHERE id = $1`, [s]); // re-saving an existing commitment
      await q(m, `UPDATE driver_vehicle_assignments SET status = 'ended', ends_at = now() WHERE id = $1`, [s]);
    }));
  });

  describe('D-41 catalogue status for booking assignments', () => {
    it('never assigns a draft category; an inactive category only serves an existing CONFIRMED booking', () => inTx(ds, async (m, f) => {
      const d = await driver(f);
      const cat = await f.category('SEATER_8');
      const v = await vehicle(f, null, cat);
      const chain = await f.bookingChain();
      await q(m, `UPDATE vehicle_categories SET status = 'draft' WHERE id = $1`, [cat]);
      await dbError(m, () => booked(m, f, d, v, chain.bookingId), /category is not available for new assignments/);
      await q(m, `UPDATE vehicle_categories SET status = 'inactive' WHERE id = $1`, [cat]);
      await dbError(m, () => booked(m, f, d, v, chain.bookingId), /category is not available for new assignments/); // pending_payment: a NEW sale, not a commitment
      await q(m, `UPDATE bookings SET booking_status = 'confirmed', confirmed_at = now() WHERE id = $1`, [chain.bookingId]);
      await expect(booked(m, f, d, v, chain.bookingId)).resolves.toBeDefined(); // confirmed before the category was withdrawn
      // everything else still applies to that confirmed booking
      const stranger = await driver(f, { licenceClass: 'NORULE_CLASS' });
      const vs = await vehicle(f, null, cat); const other = (await f.bookingChain()).bookingId;
      await dbError(m, () => booked(m, f, stranger, vs, other), /category is not available|no approved licence-class rule/);
    }));

    it('refuses a new assignment to a closed booking', () => inTx(ds, async (m, f) => {
      const d = await driver(f); const v = await vehicle(f);
      const chain = await f.bookingChain();
      await q(m, `UPDATE bookings SET booking_status = 'expired' WHERE id = $1`, [chain.bookingId]);
      await dbError(m, () => booked(m, f, d, v, chain.bookingId), /closed and cannot receive a new assignment/);
    }));
  });

  describe('existing commitments', () => {
    it('are never cancelled, ended or rewritten when eligibility changes afterwards', () => inTx(ds, async (m, f) => {
      const p = await partner(m, f);
      const d = await driver(f, { partnerId: p }); const v = await vehicle(f, p);
      const s = await standing(m, f, d, v); const b = await booked(m, f, d, v);
      const before = { s: (await q(m, `SELECT status, ends_at FROM driver_vehicle_assignments WHERE id = $1`, [s]))[0], b: (await q(m, `SELECT status, starts_at, ends_at FROM booking_assignments WHERE id = $1`, [b]))[0] };
      await q(m, `UPDATE fleet_partners SET approval_status = 'suspended', operational_status = 'suspended' WHERE id = $1`, [p]);
      await q(m, `UPDATE licence_vehicle_class_rules SET status = 'retired' WHERE licence_class = 'TESTCLASS'`);
      await q(m, `UPDATE vehicle_categories SET status = 'inactive' WHERE id = (SELECT vehicle_category_id FROM vehicles WHERE id = $1)`, [v]);
      expect((await q(m, `SELECT status, ends_at FROM driver_vehicle_assignments WHERE id = $1`, [s]))[0]).toEqual(before.s);
      expect((await q(m, `SELECT status, starts_at, ends_at FROM booking_assignments WHERE id = $1`, [b]))[0]).toEqual(before.b);
    }));
  });
});
