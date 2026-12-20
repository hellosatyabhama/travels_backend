import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import { apiToMinor, MoneyError } from './money';

/** A business rule or a missing policy: always 422 with a stable machine code (never a silent default). */
export const blocked = (code: string, message: string) => new UnprocessableEntityException({ message: `${code}: ${message}`, code });
/** The mandatory payout limits, or a 422 (PAYOUT_LIMITS_UNCONFIGURED / PAYOUT_LIMITS_INVALID). Call before anything that creates or moves a payout obligation. */
export function requirePayoutLimits(cfg: { payoutLimits(): ReturnType<import('./finance.config').FinanceConfig['payoutLimits']> }): { min: bigint; max: bigint } {
  const l = cfg.payoutLimits();
  if (!l.ok) throw blocked(l.code, l.message);
  return { min: l.min, max: l.max };
}
export const notFound = (what: string) => new NotFoundException({ message: `${what.toUpperCase().replace(/ /g, '_')}_NOT_FOUND`, code: `${what.toUpperCase().replace(/ /g, '_')}_NOT_FOUND` });
export const conflict = (code: string, message: string) => new ConflictException({ message: `${code}: ${message}`, code });
export const forbidden = (code: string, message: string) => new ForbiddenException({ message: `${code}: ${message}`, code });

/** Audit row for a financial action. Values are states, ids and amounts only: never an account identifier, address, document body or credential. */
export async function auditFinance(m: EntityManager, a: {
  actorUserId: string | null; action: string; entityType: string; entityId: string; before?: Record<string, unknown>; after?: Record<string, unknown>; reason?: string | null; requestId?: string | null;
}): Promise<void> {
  await m.query(
    `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, correlation_id, before_values, after_values, reason) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8)`,
    [a.actorUserId, a.action, a.entityType, a.entityId, a.requestId ?? null, a.before ? JSON.stringify(a.before) : null, JSON.stringify(a.after ?? {}), a.reason ?? null]);
}

/** UPDATE/DELETE ... RETURNING through a pooled query returns [rows, count]; this normalises it (same helper as the rest of the codebase). */
export { returnedRows } from '../auth/crypto/db-rows';

/** Domain events of this phase. IDS AND STATUS ONLY: never an amount-bearing document body, a bank identifier, a name or an address. */
export const FINANCE_EVENTS = {
  invoiceIssued: 'invoice.issued', creditNoteIssued: 'credit_note.issued', earningRecognized: 'earning.recognized', settlementApproved: 'settlement.approved',
  payoutRequested: 'payout.requested', payoutApproved: 'payout.approved', payoutCompleted: 'payout.completed', payoutFailed: 'payout.failed', exceptionRaised: 'finance.exception_raised',
} as const;

@Injectable()
export class FinanceEvents {
  constructor(private readonly outbox: OutboxService) {}
  /** Writes the event in the CALLER'S transaction (it exists only if the business change commits). */
  async publish(m: EntityManager, type: (typeof FINANCE_EVENTS)[keyof typeof FINANCE_EVENTS], aggregateType: string, aggregateId: string, data: Record<string, string | number | boolean | null> = {}): Promise<void> {
    await this.outbox.publish(m, { eventType: type, aggregateType, aggregateId, payload: { version: 1, aggregateId, occurredAt: new Date().toISOString(), ...data } });
  }
}

/** Raises (or re-opens the existing) blocking exception for a blocked operation. Idempotent per dedupe key. Runs on the pool, outside the failed business transaction. */
@Injectable()
export class FinanceExceptions {
  constructor(private readonly ds: DataSource) {}
  async raise(a: { type: string; dedupeKey: string; summary: string; severity?: 'warning' | 'blocking'; sourceType?: string | null; sourceId?: string | null; bookingId?: string | null; tripId?: string | null; details?: Record<string, unknown>; runId?: string | null }, m?: EntityManager): Promise<{ id: string; created: boolean }> {
    const q = (m ?? this.ds).query.bind(m ?? this.ds);
    // A recurrence of a CLOSED exception is a NEW record (key#rN): resolving or dismissing an exception never hides the discrepancy if its cause is still there.
    // Exact-key probes only (the unique index serves each); recurrences of one discrepancy are few, so the walk is short.
    let n = 0;
    for (;; n++) {
      const key = n === 0 ? a.dedupeKey : `${a.dedupeKey}#r${n}`;
      const row = (await q(`SELECT id, status FROM financial_exceptions WHERE dedupe_key = $1`, [key]))[0];
      if (!row) break;
      if (row.status === 'open' || row.status === 'under_review') return { id: row.id, created: false };
    }
    const key = n === 0 ? a.dedupeKey : `${a.dedupeKey}#r${n}`;
    const r = await q(
      `INSERT INTO financial_exceptions (exception_type, severity, dedupe_key, source_type, source_id, booking_id, trip_id, reconciliation_run_id, summary, details)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`,
      [a.type, a.severity ?? 'blocking', key, a.sourceType ?? null, a.sourceId ?? null, a.bookingId ?? null, a.tripId ?? null, a.runId ?? null, a.summary.slice(0, 300), JSON.stringify(a.details ?? {})]);
    if (r.length) return { id: r[0].id, created: true };
    return { id: (await q(`SELECT id FROM financial_exceptions WHERE dedupe_key = $1`, [key]))[0].id, created: false }; // lost a race to an identical raise
  }
}

/** Resolves the beneficiary profile of the AUTHENTICATED user. The id never comes from the client. */
@Injectable()
export class FinanceActors {
  constructor(private readonly ds: DataSource) {}
  async customerId(userId: string): Promise<string> {
    const r = await this.ds.query(`SELECT id FROM customer_profiles WHERE user_id = $1 AND deleted_at IS NULL`, [userId]);
    if (!r.length) throw notFound('customer profile');
    return r[0].id;
  }
  async driverId(userId: string): Promise<string> {
    const r = await this.ds.query(`SELECT id FROM driver_profiles WHERE user_id = $1 AND deleted_at IS NULL`, [userId]);
    if (!r.length) throw notFound('driver profile');
    return r[0].id;
  }
}

/** A money value from a REQUEST (JSON integer), as BigInt; anything else is a controlled 400 (never rounded, parsed from a string or truncated). The DTO validators refuse the same values first. */
export function minorIn(v: unknown, o: { signed?: boolean } = {}): bigint {
  try { return apiToMinor(v, o); }
  catch (e) { if (e instanceof MoneyError) throw new BadRequestException({ message: `${e.code}: ${e.message}`, code: e.code }); throw e; }
}
