import { DataSource } from 'typeorm';
import { createTestDataSource } from './support/test-db';
import { dbError, inTx, q } from './support/helpers';

describe('Phase 9 forward migration (AuthPhase9)', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  describe('driver profiles may exist before licence onboarding', () => {
    const insertProfile = (m: any, userId: string, extra = '', params: unknown[] = []) =>
      q(m, `INSERT INTO driver_profiles (user_id, approval_status, eligibility_status${extra ? ', ' + extra.split('|')[0] : ''}) VALUES ($1,'pending_documents','ineligible'${extra ? ', ' + extra.split('|')[1] : ''}) RETURNING id`, [userId, ...params]);

    it('accepts a profile with no licence details (registration before onboarding)', () =>
      inTx(ds, async (m, f) => {
        const u = await f.user({ accountType: 'driver' });
        const [row] = await insertProfile(m, u);
        expect(row.id).toBeTruthy();
      }));

    it('licence fields are all-or-none', () =>
      inTx(ds, async (m, f) => {
        const u = await f.user({ accountType: 'driver' });
        await dbError(m, () => insertProfile(m, u, 'licence_number_last4|$2', ['1234']), /licence_all_or_none/);
      }));

    it('a profile cannot enter review or approval without licence details', () =>
      inTx(ds, async (m, f) => {
        const u = await f.user({ accountType: 'driver' });
        const [row] = await insertProfile(m, u);
        await dbError(m, () => q(m, `UPDATE driver_profiles SET approval_status = 'under_review' WHERE id = $1`, [row.id]), /review_requires_licence/i);
      }));
  });

  describe('authentication event vocabulary', () => {
    const insertEvent = (m: any, type: string) => q(m, `INSERT INTO authentication_events (event_type) VALUES ($1)`, [type]);

    it.each(['registration_completed', 'google_authenticated', 'email_verification_requested', 'password_set', 'recovery_codes_regenerated', 'account_provisioned', 'authorization_denied', 'role_changed'])('accepts %s', (type) =>
      inTx(ds, async (m) => { await insertEvent(m, type); }));

    it('still rejects unknown event types', () =>
      inTx(ds, async (m) => {
        await dbError(m, () => insertEvent(m, 'made_up_event'), /event_type/);
      }));
  });

  it('seed baseline: 9 roles, 108 permissions, 318 role-permission mappings (315 + OPERATIONS fleet:approve, vehicles:approve and drivers:approve, Phase 11 decision D-02)', async () => {
    const [r] = await ds.query(`SELECT (SELECT count(*)::int FROM roles) roles, (SELECT count(*)::int FROM permissions) perms, (SELECT count(*)::int FROM role_permissions) maps`);
    expect(r).toEqual({ roles: 9, perms: 108, maps: 318 });
  });
});
