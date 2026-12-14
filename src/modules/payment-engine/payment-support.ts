import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EntityManager } from 'typeorm';
import { returnedRows } from '../auth/crypto/db-rows';
import { minor } from '../commercial/common';
import { PaymentProvider, ProviderError } from '../payments/provider/provider.types';

export type PayActor = 'customer' | 'staff' | 'system' | 'provider';
export const NIL_UUID = '00000000-0000-0000-0000-000000000000';

/** The enabled provider, or 503 (the provider is OFF by default). */
export function requireProvider(p: PaymentProvider | null): PaymentProvider {
  if (!p) throw new ServiceUnavailableException({ message: 'PAYMENT_PROVIDER_DISABLED: online payments are not enabled', code: 'PAYMENT_PROVIDER_DISABLED' });
  return p;
}

export function providerHttpError(e: unknown): never {
  if (e instanceof ProviderError) {
    if (e.kind === 'rejected') throw new ConflictException({ message: `PAYMENT_PROVIDER_REJECTED: the payment provider refused the request (${e.code})`, code: 'PAYMENT_PROVIDER_REJECTED' });
    throw new ServiceUnavailableException({ message: 'PAYMENT_PROVIDER_UNAVAILABLE: the payment provider could not be reached; the outcome will be confirmed automatically, please retry shortly', code: 'PAYMENT_PROVIDER_UNAVAILABLE' });
  }
  throw e;
}

export async function addPaymentHistory(m: EntityManager, orderId: string, from: string | null, to: string, actor: PayActor, userId: string | null, reason: string | null): Promise<void> {
  await m.query(`INSERT INTO payment_status_history (payment_order_id, from_status, to_status, actor_type, actor_user_id, reason) VALUES ($1,$2,$3,$4,$5,$6)`, [orderId, from, to, actor === 'provider' ? 'system' : actor, userId, reason]);
}
export async function addRefundHistory(m: EntityManager, refundId: string, from: string | null, to: string, actor: PayActor, userId: string | null, reason: string | null): Promise<void> {
  await m.query(`INSERT INTO refund_status_history (refund_id, from_status, to_status, actor_type, actor_user_id, reason) VALUES ($1,$2,$3,$4,$5,$6)`, [refundId, from, to, actor === 'provider' ? 'system' : actor, userId, reason]);
}

/** Order status change with history; ignores a no-op and a move the transition guard would refuse (terminal order). */
export async function setOrderStatus(m: EntityManager, orderId: string, to: string, actor: PayActor, reason: string, from?: string[]): Promise<boolean> {
  const rows: any[] = returnedRows(await m.query(
    `UPDATE payment_orders SET status = $2, version = version + 1 WHERE id = $1 AND status <> $2 AND ($3::text[] IS NULL OR status = ANY($3)) RETURNING (SELECT status FROM payment_orders WHERE id = $1) AS prev`,
    [orderId, to, from ?? null]));
  if (!rows.length) return false;
  await addPaymentHistory(m, orderId, rows[0].prev, to, actor, null, reason);
  return true;
}

export interface ExceptionInput { bookingId: string; orderId?: string | null; transactionId?: string | null; changeRequestId?: string | null; kind: string; amountMinor: bigint; currency: string; reasonCode: string; detail?: Record<string, unknown> }
/** Opens (or returns the already open) exception for this capture and kind. Never overwrites an existing case. */
export async function openException(m: EntityManager, e: ExceptionInput): Promise<{ id: string; created: boolean }> {
  const ins: any[] = returnedRows(await m.query(
    `INSERT INTO payment_exceptions (booking_id, payment_order_id, payment_transaction_id, change_request_id, kind, amount_minor, currency, reason_code, detail)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)
     ON CONFLICT (payment_transaction_id, kind) WHERE payment_transaction_id IS NOT NULL AND status <> 'resolved' DO NOTHING RETURNING id`,
    [e.bookingId, e.orderId ?? null, e.transactionId ?? null, e.changeRequestId ?? null, e.kind, e.amountMinor.toString(), e.currency, e.reasonCode, JSON.stringify(e.detail ?? {})]));
  if (ins.length) return { id: ins[0].id, created: true };
  const ex = (await m.query(`SELECT id FROM payment_exceptions WHERE payment_transaction_id = $1 AND kind = $2 AND status <> 'resolved'`, [e.transactionId, e.kind]))[0];
  return { id: ex.id, created: false };
}

/** Captured money allocated to the booking toward its price (advance, balance, full). Change fees are separate. */
export async function allocatedToPrice(m: EntityManager, bookingId: string): Promise<bigint> {
  return BigInt((await m.query(`SELECT COALESCE(SUM(amount_minor), 0)::text AS n FROM payment_allocations WHERE booking_id = $1 AND allocation_type IN ('advance','balance','full')`, [bookingId]))[0].n);
}
export async function allocatedToChange(m: EntityManager, changeId: string): Promise<bigint> {
  return BigInt((await m.query(
    `SELECT COALESCE(SUM(a.amount_minor), 0)::text AS n FROM payment_allocations a JOIN payment_transactions t ON t.id = a.payment_transaction_id JOIN payment_orders o ON o.id = t.payment_order_id WHERE o.change_request_id = $1 AND a.allocation_type = 'change'`, [changeId]))[0].n);
}
export async function refundedForBooking(m: EntityManager, bookingId: string, statuses = ['succeeded']): Promise<bigint> {
  return BigInt((await m.query(`SELECT COALESCE(SUM(amount_minor), 0)::text AS n FROM refunds WHERE booking_id = $1 AND status = ANY($2)`, [bookingId, statuses]))[0].n);
}

export const cfgBool = (c: ConfigService, k: string): boolean => c.get(k) === true || c.get(k) === 'true';
export const cfgInt = (c: ConfigService, k: string, d: number): number => { const n = Number(c.get(k)); return Number.isFinite(n) && n > 0 ? n : d; };
export const money = (v: unknown) => minor(v);

/** Business-time (Asia/Kolkata) calendar day [00:00, 24:00) as UTC instants. */
export function istDayWindow(day: string): { from: Date; to: Date } {
  const from = new Date(`${day}T00:00:00+05:30`);
  return { from, to: new Date(from.getTime() + 86_400_000) };
}

/** The shared page envelope ({ items, pagination }) used by every list in the API. */
export function paged<T>(r: { total: number; items: T[] }, q: { page: number; limit: number }) {
  const totalPages = Math.max(1, Math.ceil(r.total / q.limit));
  return { items: r.items, pagination: { page: q.page, limit: q.limit, total: r.total, totalPages, hasNextPage: q.page < totalPages, hasPreviousPage: q.page > 1 } };
}
