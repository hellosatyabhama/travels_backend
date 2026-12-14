import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';

/** What an idempotent operation produced; it is stored and replayed verbatim for a retry of the same request. */
export interface IdempotentResult<T> { code: number; body: T; resourceType?: string; resourceId?: string }
export interface IdempotentCall { scope: string; actorId: string | null; key: string | undefined; request: unknown }

const KEY_RE = /^[A-Za-z0-9._:-]{8,128}$/;
const NIL = '00000000-0000-0000-0000-000000000000';

/** Deterministic JSON: object keys sorted, so equal requests always fingerprint equally. */
function stable(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}`;
}

/**
 * Retry safety for state-changing operations, on the existing `idempotency_records` table (unique per scope, actor and key).
 *
 * The record is written in THE SAME TRANSACTION as the business change:
 *   - success: the change and the stored response commit together; a retry replays the stored response and changes nothing.
 *   - failure: everything, the record included, rolls back, so a failed attempt never leaves a "successful" record and a retry runs again.
 *   - concurrency: two identical requests meet at the unique index; the second waits for the first, then replays its result (or, if the
 *     first rolled back, performs the work itself). A wait longer than IDEMPOTENCY_WAIT_MS answers 409 IDEMPOTENCY_IN_PROGRESS.
 *   - the same key with a different request is refused (409 IDEMPOTENCY_KEY_REUSED); keys are scoped to the operation and the actor.
 * Only the SHA-256 fingerprint of the request is stored (never the request body); the response body is stored as returned to the caller.
 * A record is replayable for IDEMPOTENCY_TTL_HOURS; an expired record is replaced.
 */
@Injectable()
export class IdempotencyService {
  /** ConfigService is optional so the module can be composed in isolation (persistence-only tests); the TTL then uses its default. */
  constructor(private readonly ds: DataSource, @Optional() private readonly config?: ConfigService) {}

  private ttlHours(): number {
    const v = Number(this.config?.get('IDEMPOTENCY_TTL_HOURS'));
    return Number.isInteger(v) && v >= 1 ? v : 24;
  }

  async run<T>(call: IdempotentCall, work: (m: EntityManager) => Promise<IdempotentResult<T>>): Promise<{ code: number; body: T; replayed: boolean }> {
    if (!call.key) throw new BadRequestException({ message: 'IDEMPOTENCY_KEY_REQUIRED: send an Idempotency-Key header (8-128 characters: letters, digits, . _ : -)', code: 'IDEMPOTENCY_KEY_REQUIRED' });
    if (!KEY_RE.test(call.key)) throw new BadRequestException({ message: 'IDEMPOTENCY_KEY_INVALID: the Idempotency-Key must be 8-128 characters of letters, digits, . _ : -', code: 'IDEMPOTENCY_KEY_INVALID' });
    const fingerprint = createHash('sha256').update(stable({ scope: call.scope, request: call.request })).digest('hex');
    try {
      return await this.ds.transaction(async (m) => {
        await m.query(`SET LOCAL lock_timeout = '10s'`);
        await m.query(`DELETE FROM idempotency_records WHERE scope = $1 AND COALESCE(actor_id, $2::uuid) = COALESCE($3::uuid, $2::uuid) AND idempotency_key = $4 AND expires_at <= now()`, [call.scope, NIL, call.actorId, call.key]);
        const ins: any[] = await m.query(
          `INSERT INTO idempotency_records (scope, actor_id, idempotency_key, request_fingerprint, status, expires_at)
           VALUES ($1, $2, $3, $4, 'in_progress', now() + ($5::int * interval '1 hour'))
           ON CONFLICT (scope, COALESCE(actor_id, '00000000-0000-0000-0000-000000000000'::uuid), idempotency_key) DO NOTHING RETURNING id`,
          [call.scope, call.actorId, call.key, fingerprint, this.ttlHours()]);
        if (!ins.length) {
          const ex: any[] = await m.query(
            `SELECT request_fingerprint, status, response_code, response_body FROM idempotency_records
              WHERE scope = $1 AND COALESCE(actor_id, $2::uuid) = COALESCE($3::uuid, $2::uuid) AND idempotency_key = $4`, [call.scope, NIL, call.actorId, call.key]);
          const r = ex[0];
          if (!r) throw new ConflictException({ message: 'IDEMPOTENCY_IN_PROGRESS: the same request is still being processed, retry shortly', code: 'IDEMPOTENCY_IN_PROGRESS' });
          if (r.request_fingerprint.trim() !== fingerprint) throw new ConflictException({ message: 'IDEMPOTENCY_KEY_REUSED: this Idempotency-Key was already used for a different request', code: 'IDEMPOTENCY_KEY_REUSED' });
          if (r.status !== 'completed') throw new ConflictException({ message: 'IDEMPOTENCY_IN_PROGRESS: the same request is still being processed, retry shortly', code: 'IDEMPOTENCY_IN_PROGRESS' });
          return { code: r.response_code as number, body: r.response_body as T, replayed: true };
        }
        const out = await work(m);
        await m.query(
          `UPDATE idempotency_records SET status = 'completed', response_code = $5, response_body = $6::jsonb, resource_type = $7, resource_id = $8
            WHERE scope = $1 AND COALESCE(actor_id, $2::uuid) = COALESCE($3::uuid, $2::uuid) AND idempotency_key = $4`,
          [call.scope, NIL, call.actorId, call.key, out.code, JSON.stringify(out.body), out.resourceType ?? null, out.resourceId ?? null]);
        return { code: out.code, body: out.body, replayed: false };
      });
    } catch (e: any) {
      if (e?.code === '55P03') throw new ConflictException({ message: 'IDEMPOTENCY_IN_PROGRESS: the same request is still being processed, retry shortly', code: 'IDEMPOTENCY_IN_PROGRESS' });
      throw e;
    }
  }
}
