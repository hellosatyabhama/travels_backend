import { DataSource, EntityManager } from 'typeorm';
import { createTestDataSource } from './support/test-db';
import { dbError, inTx, q } from './support/helpers';
import { DbFactory } from '../../src/database/factories/db-factory';

const on = (days = 0) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/** Phase 11.14: the shared driver evaluation (fn_driver_eligibility_blockers / fn_driver_blocking_gaps / fn_driver_document_valid). */
describe('driver eligibility evaluator (Phase 11.14)', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  const blockers = async (m: EntityManager, id: string, d = on()) => (await q(m, `SELECT fn_driver_eligibility_blockers($1, $2::date) AS b`, [id, d]))[0].b as string[];
  const gaps = async (m: EntityManager, id: string, d = on()) => (await q(m, `SELECT fn_driver_blocking_gaps($1, $2::date) AS g`, [id, d]))[0].g as string[];
  async function approvedDriver(m: EntityManager, f: DbFactory) {
    const d = await f.driver({ eligible: true });
    await f.approveRequiredDocuments({ driverId: d.driverId });
    return d;
  }
  async function partner(m: EntityManager, f: DbFactory, approval: string, operational: string): Promise<string> {
    const staff = await f.staff();
    const ok = approval === 'approved' || approval === 'suspended';
    return (await q(m, `INSERT INTO fleet_partners (partner_type, legal_name, contact_name, contact_phone, approval_status, operational_status, approved_by, approved_at)
       VALUES ('business', $1, 'Contact Person', '+919876543210', $2, $3, $4, $5) RETURNING id`,
      [`Fictional Fleet ${Math.random().toString(36).slice(2, 8)}`, approval, operational, ok ? staff : null, ok ? new Date().toISOString() : null]))[0].id;
  }

  it('an approved driver with a valid licence and every required document has no blockers', () => inTx(ds, async (m, f) => {
    const d = await approvedDriver(m, f);
    expect(await blockers(m, d.driverId)).toEqual([]);
    expect(await gaps(m, d.driverId)).toEqual([]);
  }));

  it('an unknown or soft-deleted driver is reported, never treated as eligible', () => inTx(ds, async (m, f) => {
    expect(await blockers(m, '00000000-0000-4000-8000-000000000001')).toEqual(['DRIVER_NOT_FOUND']);
    const d = await approvedDriver(m, f);
    await q(m, `UPDATE driver_profiles SET deleted_at = now() WHERE id = $1`, [d.driverId]);
    expect(await blockers(m, d.driverId)).toEqual(['DRIVER_NOT_FOUND']);
  }));

  it('reports every applicable blocker for a driver who has only registered', () => inTx(ds, async (m, f) => {
    const userId = await f.user({ accountType: 'driver' });
    const id = (await q(m, `INSERT INTO driver_profiles (user_id) VALUES ($1) RETURNING id`, [userId]))[0].id;
    const b = await blockers(m, id);
    expect(b).toEqual(expect.arrayContaining(['DRIVER_NOT_APPROVED', 'LICENCE_MISSING', 'DOCUMENTS_NONCOMPLIANT']));
    expect(b).not.toContain('PARTNER_NOT_OPERATIONAL');
    expect(await gaps(m, id)).toEqual(expect.arrayContaining(['DRIVER_LICENCE', 'DRIVER_IDENTITY']));
  }));

  it('approval states other than approved block (authentication status is irrelevant)', () => inTx(ds, async (m, f) => {
    for (const status of ['under_review', 'changes_requested', 'suspended', 'rejected']) {
      const d = await approvedDriver(m, f);
      await q(m, `UPDATE driver_profiles SET eligibility_status = 'ineligible' WHERE id = $1`, [d.driverId]);
      await q(m, `UPDATE driver_profiles SET approval_status = $2, approved_by = NULL, approved_at = NULL WHERE id = $1`, [d.driverId, status]);
      expect(await blockers(m, d.driverId)).toContain('DRIVER_NOT_APPROVED');
    }
  }));

  it('an expired licence blocks; the same licence is valid on an earlier evaluation date', () => inTx(ds, async (m, f) => {
    const d = await approvedDriver(m, f);
    await q(m, `UPDATE driver_profiles SET licence_valid_until = $2 WHERE id = $1`, [d.driverId, on(10)]);
    expect(await blockers(m, d.driverId, on(10))).toEqual([]);          // valid through its last day
    expect(await blockers(m, d.driverId, on(11))).toEqual(['LICENCE_EXPIRED']);
  }));

  it('a suspended or disabled account blocks', () => inTx(ds, async (m, f) => {
    const d = await approvedDriver(m, f);
    await q(m, `UPDATE users SET status = 'suspended' WHERE id = $1`, [d.userId]);
    expect(await blockers(m, d.driverId)).toEqual(['ACCOUNT_NOT_ACTIVE']);
  }));

  describe('documents', () => {
    it('a missing, rejected, superseded or expired required document is a gap; a type that does not block on expiry ignores its date', () => inTx(ds, async (m, f) => {
      const d = await approvedDriver(m, f);
      const licType = (await q(m, `SELECT id FROM document_types WHERE code = 'DRIVER_LICENCE'`))[0].id;
      const idType = (await q(m, `SELECT id FROM document_types WHERE code = 'DRIVER_IDENTITY'`))[0].id;
      // blocking type, expired on the evaluation date
      await q(m, `UPDATE driver_documents SET expires_on = $2 WHERE driver_id = $1 AND document_type_id = $3`, [d.driverId, on(5), licType]);
      expect(await gaps(m, d.driverId, on(5))).toEqual([]);
      expect(await gaps(m, d.driverId, on(6))).toEqual(['DRIVER_LICENCE']);
      // non-blocking type (blocks_assignment_when_expired = false): approval is required, its expiry date is not
      await q(m, `UPDATE driver_documents SET expires_on = $2 WHERE driver_id = $1 AND document_type_id = $3`, [d.driverId, on(-100), idType]);
      expect(await gaps(m, d.driverId)).toEqual([]);
      // not approved any more -> gap
      await q(m, `UPDATE driver_documents SET status = 'superseded' WHERE driver_id = $1 AND document_type_id = $2`, [d.driverId, idType]);
      expect(await gaps(m, d.driverId)).toEqual(['DRIVER_IDENTITY']);
      expect(await blockers(m, d.driverId)).toEqual(['DOCUMENTS_NONCOMPLIANT']);
    }));

    it('a clean scan verdict is final: the bound scan cannot be altered, so an approved document always has a hash-bound clean scan', () => inTx(ds, async (m, f) => {
      const d = await approvedDriver(m, f);
      const file = (await q(m, `SELECT file_id FROM driver_documents WHERE driver_id = $1 LIMIT 1`, [d.driverId]))[0].file_id;
      await dbError(m, () => q(m, `UPDATE stored_files SET scanned_sha256 = repeat('0', 64) WHERE id = $1`, [file]), /clean scan verdict is final/);
      expect(await gaps(m, d.driverId)).toEqual([]);
    }));
  });

  describe('partner', () => {
    it('a driver of a partner that is not approved AND active is blocked; platform drivers have no partner condition', () => inTx(ds, async (m, f) => {
      const d = await approvedDriver(m, f);
      for (const [approval, operational, blocked] of [['approved', 'active', false], ['approved', 'inactive', true], ['pending', 'inactive', true], ['suspended', 'suspended', true], ['rejected', 'inactive', true]] as const) {
        const p = await partner(m, f, approval, operational);
        await q(m, `UPDATE driver_profiles SET fleet_partner_id = $2 WHERE id = $1`, [d.driverId, p]);
        expect(await blockers(m, d.driverId)).toEqual(blocked ? ['PARTNER_NOT_OPERATIONAL'] : []);
      }
      await q(m, `UPDATE driver_profiles SET fleet_partner_id = NULL WHERE id = $1`, [d.driverId]);
      expect(await blockers(m, d.driverId)).toEqual([]);
    }));
  });
});
