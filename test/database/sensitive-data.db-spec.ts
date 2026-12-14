import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import { DataSource } from 'typeorm';
import { createTestDataSource } from './support/test-db';
import { dbError, inTx, q } from './support/helpers';
import { SensitiveDataService } from '../../src/infrastructure/sensitive/sensitive-data.service';
import { SensitiveMaintenanceService } from '../../src/infrastructure/sensitive/sensitive-maintenance.service';

const key = () => randomBytes(32).toString('base64url');
const K1 = key(), K2 = key(), BLIND = key();
const mk = (env: Record<string, unknown>) => new SensitiveDataService(new ConfigService({ SENSITIVE_BLIND_INDEX_KEY: BLIND, ...env }));

/** Phase 11.12: persistence of encrypted identifiers, blocked plaintext writes, blind-index uniqueness, controlled backfill/rotation. */
describe('sensitive identifiers: encrypted persistence, blocked plaintext, backfill and rotation (Phase 11.12)', () => {
  let ds: DataSource;
  const v1 = mk({ SENSITIVE_DATA_KEY: K1 });
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  const partner = (m: any, name = `Fictional Fleet ${randomBytes(3).toString('hex')}`) =>
    q(m, `INSERT INTO fleet_partners (partner_type, legal_name, contact_name, contact_phone) VALUES ('business', $1, 'Contact', '+919876543210') RETURNING id`, [name]).then((r: any) => r[0].id as string);

  it('stores only the envelope and the tail; no plaintext appears anywhere in the row', () => inTx(ds, async (m) => {
    const id = await partner(m);
    const p = v1.protect('fleet_partner.pan', id, 'abcde1234f');
    await q(m, `UPDATE fleet_partners SET pan_encrypted = $2, pan_last4 = $3 WHERE id = $1`, [id, p.encrypted, p.last4]);
    const row = (await q(m, `SELECT row_to_json(f)::text AS j FROM fleet_partners f WHERE id = $1`, [id]))[0].j as string;
    expect(row).not.toContain('ABCDE1234F');
    expect(row).not.toContain('abcde1234f');
    expect(row).toContain('234F'); // only the tail
    expect(v1.reveal('fleet_partner.pan', id, (await q(m, `SELECT pan_encrypted AS e FROM fleet_partners WHERE id = $1`, [id]))[0].e)).toBe('ABCDE1234F');
    await dbError(m, () => q(m, `UPDATE fleet_partners SET pan_last4 = NULL WHERE id = $1`, [id]), /pan_encrypted_all_or_none/);
  }));

  it('blocks every new plaintext write on the legacy columns', () => inTx(ds, async (m, f) => {
    await dbError(m, () => q(m, `INSERT INTO fleet_partners (partner_type, legal_name, contact_name, contact_phone, pan) VALUES ('business','X','C','+919876543210','ABCDE1234F')`), /ck_fleet_partners_no_plaintext_pan/);
    const id = await partner(m);
    await dbError(m, () => q(m, `UPDATE fleet_partners SET pan = 'ABCDE1234F' WHERE id = $1`, [id]), /ck_fleet_partners_no_plaintext_pan/);
    const v = await f.vehicle(); await f.approveRequiredDocuments({ vehicleId: v });
    for (const t of ['vehicle_documents']) await dbError(m, () => q(m, `UPDATE ${t} SET document_number = 'POL-123456' WHERE vehicle_id = $1`, [v]), /no_plaintext_document_number/);
    await dbError(m, () => q(m, `UPDATE vehicle_documents SET document_number_last4 = '1234' WHERE vehicle_id = $1`, [v]), /last4_needs_value/);
  }));

  it('rejects a ciphertext moved to another record or field (cross-record and cross-field substitution)', () => inTx(ds, async (m) => {
    const a = await partner(m), b = await partner(m);
    const p = v1.protect('fleet_partner.pan', a, 'ABCDE1234F');
    await q(m, `UPDATE fleet_partners SET pan_encrypted = $2, pan_last4 = $3 WHERE id = $1`, [a, p.encrypted, p.last4]);
    await q(m, `UPDATE fleet_partners SET pan_encrypted = (SELECT pan_encrypted FROM fleet_partners WHERE id = $1), pan_last4 = '234F' WHERE id = $2`, [a, b]); // copied by an attacker with DB write access
    const copied = (await q(m, `SELECT pan_encrypted AS e FROM fleet_partners WHERE id = $1`, [b]))[0].e;
    expect(() => v1.reveal('fleet_partner.pan', b, copied)).toThrow(/integrity/i);
    expect(() => v1.reveal('driver_profile.licence_number', a, copied)).toThrow(/integrity/i);
  }));

  it('driving-licence uniqueness works through the keyed blind index across formatting variants', () => inTx(ds, async (m, f) => {
    const d1 = await f.driver(), d2 = await f.driver();
    const set = async (driverId: string, raw: string) => {
      const p = v1.protect('driver_profile.licence_number', driverId, raw);
      await q(m, `UPDATE driver_profiles SET licence_number_encrypted = $2, licence_number_hash = $3, licence_number_last4 = $4 WHERE id = $1`, [driverId, p.encrypted, p.blindIndex, p.last4]);
    };
    await set(d1.driverId, 'KA-01 2020 0001234');
    await dbError(m, () => set(d2.driverId, 'ka01 2020/0001234'), /uq_driver_profiles_licence_hash_live|duplicate key/);
    await set(d2.driverId, 'KA01 2020 0009999'); // different number is fine
    expect(((await q(m, `SELECT licence_number_hash AS h FROM driver_profiles WHERE id = $1`, [d1.driverId]))[0].h as string)).not.toContain('KA01'); // keyed hash, not the number
  }));

  it('a failed write rolls back completely (no orphan ciphertext)', async () => {
    const name = `Rollback ${randomBytes(4).toString('hex')}`;
    await expect(ds.transaction(async (m) => {
      const id = await partner(m, name);
      const p = v1.protect('fleet_partner.pan', id, 'ABCDE1234F');
      await q(m, `UPDATE fleet_partners SET pan_encrypted = $2, pan_last4 = $3 WHERE id = $1`, [id, p.encrypted, p.last4]);
      throw new Error('boom');
    })).rejects.toThrow('boom');
    expect(await ds.query(`SELECT 1 FROM fleet_partners WHERE legal_name = $1`, [name])).toHaveLength(0);
  });

  describe('controlled backfill and rotation (committed rows in the disposable test database)', () => {
    const NO_PLAINTEXT = 'ck_fleet_partners_no_plaintext_pan';
    const created: string[] = [];
    const maint = (s: SensitiveDataService) => new SensitiveMaintenanceService(ds, s);
    const only = { fields: ['fleet_partner.pan' as const], batchSize: 2 };

    afterAll(async () => {
      if (created.length) await ds.query(`DELETE FROM fleet_partners WHERE id = ANY($1)`, [created]);
    });

    it('backfill: dry-run changes nothing; apply encrypts, verifies, clears plaintext; re-runs are idempotent; ', async () => {
      await ds.query(`ALTER TABLE fleet_partners DROP CONSTRAINT ${NO_PLAINTEXT}`); // simulate a legacy database that predates the block
      try {
        const mkLegacy = async (pan: string) => {
          const r = await ds.query(`INSERT INTO fleet_partners (partner_type, legal_name, contact_name, contact_phone, pan) VALUES ('business',$1,'C','+919876543210',$2) RETURNING id`, [`Legacy ${randomBytes(3).toString('hex')}`, pan]);
          created.push(r[0].id); return r[0].id as string;
        };
        const good = [await mkLegacy('AAAAA1111A'), await mkLegacy('BBBBB2222B'), await mkLegacy('CCCCC3333C')];
        const before = await ds.query(`SELECT id, pan, legal_name FROM fleet_partners WHERE id = ANY($1) ORDER BY id`, [good]);

        const dry = (await maint(v1).backfill({ ...only, apply: false }))[0];
        expect(dry).toMatchObject({ mode: 'dry-run', scanned: 3, converted: 3, failed: 0 });
        expect(await ds.query(`SELECT id, pan, legal_name FROM fleet_partners WHERE id = ANY($1) ORDER BY id`, [good])).toEqual(before);

        const run = (await maint(v1).backfill({ ...only, apply: true }))[0];
        expect(run).toMatchObject({ mode: 'apply', converted: 3, failed: 0, remaining: 0 });
        expect(JSON.stringify(run)).not.toMatch(/AAAAA|BBBBB|CCCCC|sb1\./); // reports carry counts only
        const rows = await ds.query(`SELECT id, pan, pan_encrypted AS e, pan_last4 AS l, legal_name FROM fleet_partners WHERE id = ANY($1)`, [good]);
        for (const r of rows) { expect(r.pan).toBeNull(); expect(r.l).toHaveLength(4); expect(v1.reveal('fleet_partner.pan', r.id, r.e)).toMatch(/^[A-C]{5}\d{4}[A-C]$/); }
        expect(rows.map((r: any) => r.legal_name).sort()).toEqual(before.filter((b: any) => good.includes(b.id)).map((b: any) => b.legal_name).sort()); // unrelated fields untouched

        const again = (await maint(v1).backfill({ ...only, apply: true }))[0];
        expect(again).toMatchObject({ scanned: 0, converted: 0, failed: 0, remaining: 0 });
      } finally {
        await ds.query(`UPDATE fleet_partners SET pan = NULL WHERE id = ANY($1)`, [created]);
        await ds.query(`ALTER TABLE fleet_partners ADD CONSTRAINT ${NO_PLAINTEXT} CHECK (pan IS NULL) NOT VALID`);
      }
    });

    it('backfill refuses to run without keys (fail closed, plaintext untouched)', async () => {
      await ds.query(`ALTER TABLE fleet_partners DROP CONSTRAINT ${NO_PLAINTEXT}`);
      try {
        const r = await ds.query(`INSERT INTO fleet_partners (partner_type, legal_name, contact_name, contact_phone, pan) VALUES ('business',$1,'C','+919876543210','DDDDD4444D') RETURNING id`, [`Legacy ${randomBytes(3).toString('hex')}`]);
        created.push(r[0].id);
        const res = (await maint(new SensitiveDataService(new ConfigService({}))).backfill({ ...only, apply: true }))[0];
        expect(res).toMatchObject({ converted: 0, failed: 1 });
        expect(Object.keys(res.failures)).toEqual(['SENSITIVE_DATA_UNAVAILABLE']);
        expect((await ds.query(`SELECT pan FROM fleet_partners WHERE id = $1`, [r[0].id]))[0].pan).toBe('DDDDD4444D');
      } finally {
        await ds.query(`UPDATE fleet_partners SET pan = NULL WHERE id = ANY($1)`, [created]);
        await ds.query(`ALTER TABLE fleet_partners ADD CONSTRAINT ${NO_PLAINTEXT} CHECK (pan IS NULL) NOT VALID`);
      }
    });

    it('rotation: old-key rows move to the active key; dry-run and re-runs are no-ops; a missing historical key is reported and the row is untouched', async () => {
      const ids: string[] = [];
      for (const pan of ['EEEEE5555E', 'FFFFF6666F']) {
        const id = (await ds.query(`INSERT INTO fleet_partners (partner_type, legal_name, contact_name, contact_phone) VALUES ('business',$1,'C','+919876543210') RETURNING id`, [`Rot ${randomBytes(3).toString('hex')}`]))[0].id;
        const p = v1.protect('fleet_partner.pan', id, pan);
        await ds.query(`UPDATE fleet_partners SET pan_encrypted = $2, pan_last4 = $3 WHERE id = $1`, [id, p.encrypted, p.last4]);
        ids.push(id); created.push(id);
      }
      const v2 = mk({ SENSITIVE_DATA_KEY: K2, SENSITIVE_DATA_KEY_VERSION: 2, SENSITIVE_DATA_PREVIOUS_KEYS: JSON.stringify({ 1: K1 }) });
      const snapshot = async () => ds.query(`SELECT id, pan_encrypted AS e, pan_last4 AS l, legal_name FROM fleet_partners WHERE id = ANY($1) ORDER BY id`, [ids]);
      const before = await snapshot();

      const dry = (await maint(v2).rotate({ ...only, apply: false }))[0];
      expect(dry).toMatchObject({ mode: 'dry-run', failed: 0 }); // also counts the rows encrypted by the backfill test above
      expect(dry.converted).toBeGreaterThanOrEqual(2);
      expect(await snapshot()).toEqual(before);

      const noHistory = mk({ SENSITIVE_DATA_KEY: K2, SENSITIVE_DATA_KEY_VERSION: 2 });
      const lost = (await maint(noHistory).rotate({ ...only, apply: true }))[0];
      expect(lost.failed).toBeGreaterThanOrEqual(2); expect(lost.failures).toHaveProperty('SENSITIVE_KEY_UNAVAILABLE');
      expect(await snapshot()).toEqual(before); // controlled failure: nothing changed

      const run = (await maint(v2).rotate({ ...only, apply: true }))[0];
      expect(run).toMatchObject({ mode: 'apply', failed: 0, remaining: 0 });
      const after = await snapshot();
      for (const r of after) { expect(v2.keyVersionOf(r.e)).toBe(2); expect(v2.reveal('fleet_partner.pan', r.id, r.e)).toMatch(/^[EF]{5}\d{4}[EF]$/); }
      expect(after.map((r: any) => [r.l, r.legal_name])).toEqual(before.map((r: any) => [r.l, r.legal_name]));
      expect((await maint(v2).rotate({ ...only, apply: true }))[0]).toMatchObject({ converted: 0, failed: 0, remaining: 0 }); // idempotent
    });
  });
});
