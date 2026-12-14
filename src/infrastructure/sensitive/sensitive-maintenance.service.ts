import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { SENSITIVE_FIELDS, SensitiveFieldDef, SensitiveFieldId } from './sensitive-fields';
import { SensitiveDataException, SensitiveDataService } from './sensitive-data.service';

export interface MaintenanceOptions { apply: boolean; batchSize?: number; fields?: SensitiveFieldId[] }
/** Counts and codes only: never a value, a ciphertext, a record id or a key. */
export interface MaintenanceReport {
  field: SensitiveFieldId; mode: 'dry-run' | 'apply'; scanned: number; converted: number; failed: number; remaining: number;
  failures: Record<string, number>;
}

/**
 * Controlled conversion utilities (run through scripts/sensitive/maintain.ts; never started automatically).
 *
 *  backfill  legacy plaintext column -> encrypted envelope + tail, clearing the plaintext IN THE SAME TRANSACTION only after the
 *            stored ciphertext has been read back and decrypted to the identical normalized value (otherwise the row rolls back).
 *  rotate    envelope under an older key version -> active key version (decrypt with the original key, encrypt with the new one).
 *
 * Both are idempotent (a converted row no longer matches the selection), resumable (keyset order, one short transaction per row,
 * rows are claimed with FOR UPDATE SKIP LOCKED so a concurrent writer is never blocked or overwritten), bounded (batch size) and
 * dry-run unless `apply` is true. Only the targeted columns are written.
 */
@Injectable()
export class SensitiveMaintenanceService {
  constructor(private readonly ds: DataSource, private readonly sensitive: SensitiveDataService) {}

  async backfill(opts: MaintenanceOptions): Promise<MaintenanceReport[]> {
    const out: MaintenanceReport[] = [];
    for (const def of this.targets(opts).filter((d) => d.plaintextColumn)) out.push(await this.backfillField(def, opts));
    return out;
  }

  async rotate(opts: MaintenanceOptions): Promise<MaintenanceReport[]> {
    const out: MaintenanceReport[] = [];
    for (const def of this.targets(opts)) out.push(await this.rotateField(def, opts));
    return out;
  }

  private targets(o: MaintenanceOptions): SensitiveFieldDef[] {
    return (o.fields ?? (Object.keys(SENSITIVE_FIELDS) as SensitiveFieldId[])).map((f) => SENSITIVE_FIELDS[f]);
  }

  private async backfillField(def: SensitiveFieldDef, o: MaintenanceOptions): Promise<MaintenanceReport> {
    const r = report(def, o);
    const pt = def.plaintextColumn!;
    let cursor = '00000000-0000-0000-0000-000000000000';
    for (;;) {
      const ids: { id: string }[] = await this.ds.query(
        `SELECT id FROM ${def.table} WHERE ${pt} IS NOT NULL AND id > $1 ORDER BY id LIMIT $2`, [cursor, o.batchSize ?? 100]);
      if (!ids.length) break;
      for (const { id } of ids) {
        cursor = id;
        r.scanned++;
        try {
          if (!o.apply) { def.normalize((await this.ds.query(`SELECT ${pt} AS v FROM ${def.table} WHERE id = $1`, [id]))[0]?.v ?? ''); r.converted++; continue; }
          const done = await this.ds.transaction(async (m) => {
            const row = (await m.query(`SELECT ${pt} AS v, ${def.encryptedColumn} AS e FROM ${def.table} WHERE id = $1 AND ${pt} IS NOT NULL FOR UPDATE SKIP LOCKED`, [id]))[0];
            if (!row) return false; // converted or locked by someone else: skipped, picked up on a later run
            const p = this.sensitive.protect(def.id, id, row.v);
            const expected = def.normalize(row.v);
            // an already-encrypted row must not be overwritten by a stale plaintext: keep the existing ciphertext only if it matches
            if (row.e && this.sensitive.reveal(def.id, id, row.e) !== expected) throw new Conflict();
            await m.query(`UPDATE ${def.table} SET ${def.encryptedColumn} = $2, ${def.last4Column} = $3, ${pt} = NULL WHERE id = $1`, [id, p.encrypted, p.last4]);
            const back = (await m.query(`SELECT ${def.encryptedColumn} AS e FROM ${def.table} WHERE id = $1`, [id]))[0].e;
            if (this.sensitive.reveal(def.id, id, back) !== expected) throw new Mismatch(); // verification failed: roll back, plaintext stays
            return true;
          });
          if (done) r.converted++;
        } catch (e) { r.failed++; tally(r, e); }
      }
    }
    r.remaining = Number((await this.ds.query(`SELECT count(*)::int AS n FROM ${def.table} WHERE ${pt} IS NOT NULL`))[0].n);
    return r;
  }

  private async rotateField(def: SensitiveFieldDef, o: MaintenanceOptions): Promise<MaintenanceReport> {
    const r = report(def, o);
    const current = this.sensitive.currentKeyVersion;
    const stale = `${def.encryptedColumn} IS NOT NULL AND split_part(${def.encryptedColumn}, '.', 2) <> '${current}'`;
    let cursor = '00000000-0000-0000-0000-000000000000';
    for (;;) {
      const ids: { id: string }[] = await this.ds.query(`SELECT id FROM ${def.table} WHERE ${stale} AND id > $1 ORDER BY id LIMIT $2`, [cursor, o.batchSize ?? 100]);
      if (!ids.length) break;
      for (const { id } of ids) {
        cursor = id;
        r.scanned++;
        try {
          if (!o.apply) {
            const e = (await this.ds.query(`SELECT ${def.encryptedColumn} AS e FROM ${def.table} WHERE id = $1`, [id]))[0]?.e;
            if (e) this.sensitive.reveal(def.id, id, e); // proves decryptability only; plaintext is discarded
            r.converted++; continue;
          }
          const done = await this.ds.transaction(async (m) => {
            const row = (await m.query(`SELECT ${def.encryptedColumn} AS e FROM ${def.table} WHERE id = $1 AND ${stale} FOR UPDATE SKIP LOCKED`, [id]))[0];
            if (!row) return false;
            const next = this.sensitive.rotate(def.id, id, row.e);
            await m.query(`UPDATE ${def.table} SET ${def.encryptedColumn} = $2 WHERE id = $1`, [id, next]);
            const back = (await m.query(`SELECT ${def.encryptedColumn} AS e FROM ${def.table} WHERE id = $1`, [id]))[0].e;
            if (this.sensitive.reveal(def.id, id, back) !== this.sensitive.reveal(def.id, id, row.e)) throw new Mismatch();
            return true;
          });
          if (done) r.converted++;
        } catch (e) { r.failed++; tally(r, e); }
      }
    }
    r.remaining = Number((await this.ds.query(`SELECT count(*)::int AS n FROM ${def.table} WHERE ${stale}`))[0].n);
    return r;
  }
}

class Mismatch extends Error {}
class Conflict extends Error {}
const report = (def: SensitiveFieldDef, o: MaintenanceOptions): MaintenanceReport => ({ field: def.id, mode: o.apply ? 'apply' : 'dry-run', scanned: 0, converted: 0, failed: 0, remaining: 0, failures: {} });
function tally(r: MaintenanceReport, e: unknown): void {
  const code = e instanceof SensitiveDataException ? e.code : e instanceof Mismatch ? 'VERIFICATION_MISMATCH' : e instanceof Conflict ? 'EXISTING_CIPHERTEXT_DIFFERS' : (e as any)?.getResponse?.()?.code ?? 'ERROR';
  r.failures[code] = (r.failures[code] ?? 0) + 1;
}
