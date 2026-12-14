import { EntityManager } from 'typeorm';
import { allocatedToChange, allocatedToPrice } from './payment-support';

export type ObligationPurpose = 'advance' | 'full' | 'balance' | 'change';
export interface Obligation { purpose: ObligationPurpose; amountMinor: bigint; paidMinor: bigint; dueMinor: bigint; deadlineAt: Date | null; changeRequestId: string | null }

/**
 * What a booking currently owes. There is no obligations table: an obligation is DERIVED from the immutable booking price snapshot and the
 * verified allocations, so it can never drift from them and a tariff change can never alter it.
 *  - pending_payment booking: the amount due now (advance, or full when the advance equals the total) until the inventory hold lapses.
 *  - confirmed booking: the outstanding balance (no deadline is configured by the business yet).
 *  - each reschedule awaiting its fee: that fee until the change expires.
 * Cancelled, expired and completed bookings owe nothing.
 */
export async function obligationsFor(m: EntityManager, b: { id: string; booking_status: string; total_minor: string | number; amount_due_now_minor: string | number }): Promise<Obligation[]> {
  const out: Obligation[] = [];
  const total = BigInt(b.total_minor); const dueNow = BigInt(b.amount_due_now_minor);
  const paid = await allocatedToPrice(m, b.id);
  if (b.booking_status === 'pending_payment') {
    const hold = (await m.query(`SELECT expires_at FROM inventory_holds WHERE booking_id = $1 AND change_request_id IS NULL AND status = 'active'`, [b.id]))[0];
    out.push({ purpose: dueNow >= total ? 'full' : 'advance', amountMinor: dueNow, paidMinor: paid, dueMinor: paid >= dueNow ? 0n : dueNow - paid, deadlineAt: hold ? new Date(hold.expires_at) : null, changeRequestId: null });
  } else if (b.booking_status === 'confirmed') {
    out.push({ purpose: 'balance', amountMinor: total, paidMinor: paid, dueMinor: paid >= total ? 0n : total - paid, deadlineAt: null, changeRequestId: null });
    for (const c of await m.query(`SELECT id, amount_due_minor, expires_at FROM booking_change_requests WHERE booking_id = $1 AND status = 'pending_payment' ORDER BY created_at, id`, [b.id])) {
      const cp = await allocatedToChange(m, c.id); const amt = BigInt(c.amount_due_minor);
      out.push({ purpose: 'change', amountMinor: amt, paidMinor: cp, dueMinor: cp >= amt ? 0n : amt - cp, deadlineAt: c.expires_at ? new Date(c.expires_at) : null, changeRequestId: c.id });
    }
  }
  return out;
}
