import { DataSource } from 'typeorm';
import { createTestDataSource } from './support/test-db';
import { dbError, inTx, q } from './support/helpers';
import { DbFactory } from '../../src/database/factories/db-factory';

/** Phase 14 database guards: they hold for EVERY writer, so no service bug or direct SQL can corrupt payment or refund history. */
describe('payments, refunds and exceptions: database guards (Phase 14)', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  it('allows only one open payment order per booking obligation, and a closed one frees the slot', () =>
    inTx(ds, async (m, f) => {
      const { bookingId } = await f.bookingChain();
      const open = (status: string) => q(m, `INSERT INTO payment_orders (booking_id, purpose, amount_minor, currency, provider, status) VALUES ($1,'advance',1000,'INR','testpay',$2) RETURNING id`, [bookingId, status]);
      const first = (await open('created'))[0].id;
      await dbError(m, () => open('pending'), /uq_payment_orders_one_open_per_obligation/);
      await q(m, `UPDATE payment_orders SET status = 'cancelled' WHERE id = $1`, [first]);
      await open('pending');
    }));

  it('freezes what a payment order and a captured transaction are, and refuses backward status moves', () =>
    inTx(ds, async (m, f) => {
      const { bookingId } = await f.bookingChain();
      const order = await f.paymentOrder(bookingId, 5000);
      const txn = await f.capture(order, 5000);
      await dbError(m, () => q(m, `UPDATE payment_orders SET amount_minor = 1 WHERE id = $1`, [order]), /cannot be changed|immutable|not permitted/);
      await dbError(m, () => q(m, `UPDATE payment_transactions SET amount_minor = 1 WHERE id = $1`, [txn]), /cannot be changed|immutable|not permitted/);
      await dbError(m, () => q(m, `UPDATE payment_transactions SET status = 'pending' WHERE id = $1`, [txn]), /cannot change from succeeded to pending/);
      await q(m, `UPDATE payment_orders SET status = 'paid' WHERE id = $1`, [order]);
      await dbError(m, () => q(m, `UPDATE payment_orders SET status = 'pending' WHERE id = $1`, [order]), /cannot change from paid to pending/);
    }));

  it('an allocation must belong to the same booking as its payment order', () =>
    inTx(ds, async (m, f) => {
      const a = await f.bookingChain(); const b = await f.bookingChain();
      const txn = await f.capture(await f.paymentOrder(a.bookingId, 5000), 5000);
      await dbError(m, () => q(m, `INSERT INTO payment_allocations (payment_transaction_id, booking_id, allocation_type, amount_minor) VALUES ($1,$2,'advance',100)`, [txn, b.bookingId]), /differs from the booking of the payment order/);
    }));

  it('refunds follow requested -> approved -> processing -> succeeded|failed only, and a finished refund execution is final', () =>
    inTx(ds, async (m, f) => {
      const { bookingId, userId } = await f.bookingChain();
      const txn = await f.capture(await f.paymentOrder(bookingId, 10000), 10000);
      const r = (await q(m, `INSERT INTO refunds (booking_id, payment_transaction_id, amount_minor, currency, reason, requested_by) VALUES ($1,$2,4000,'INR','t',$3) RETURNING id`, [bookingId, txn, userId]))[0].id;
      await dbError(m, () => q(m, `UPDATE refunds SET status = 'succeeded' WHERE id = $1`, [r]), /cannot change from requested to succeeded/);
      await dbError(m, () => q(m, `UPDATE refunds SET amount_minor = 5000 WHERE id = $1`, [r]), /cannot be changed|immutable|not permitted/);
      await q(m, `UPDATE refunds SET status = 'approved', approved_by = $2, approved_at = now() WHERE id = $1`, [r, userId]);
      await q(m, `UPDATE refunds SET status = 'processing' WHERE id = $1`, [r]);
      const rt = (await q(m, `INSERT INTO refund_transactions (refund_id, direction, amount_minor, currency, status, provider) VALUES ($1,'outbound',4000,'INR','pending','testpay') RETURNING id`, [r]))[0].id;
      await q(m, `UPDATE refund_transactions SET provider_refund_id = 'rfnd_1' WHERE id = $1`, [rt]);
      await dbError(m, () => q(m, `UPDATE refund_transactions SET provider_refund_id = 'rfnd_2' WHERE id = $1`, [rt]), /cannot change/);
      await q(m, `UPDATE refund_transactions SET status = 'succeeded' WHERE id = $1`, [rt]);
      await dbError(m, () => q(m, `UPDATE refund_transactions SET status = 'failed' WHERE id = $1`, [rt]), /cannot change from/);
      await q(m, `UPDATE refunds SET status = 'succeeded' WHERE id = $1`, [r]);
      await dbError(m, () => q(m, `UPDATE refunds SET status = 'failed' WHERE id = $1`, [r]), /cannot change from succeeded/);
    }));

  it('payment exceptions are never deleted, keep their identity, and a resolved case is final; captured money cannot be "accepted"', () =>
    inTx(ds, async (m, f) => {
      const { bookingId, userId } = await f.bookingChain();
      const txn = await f.capture(await f.paymentOrder(bookingId, 7000), 7000);
      const ex = (await q(m, `INSERT INTO payment_exceptions (booking_id, payment_transaction_id, kind, amount_minor, currency, reason_code) VALUES ($1,$2,'late_payment',7000,'INR','HOLD_EXPIRED') RETURNING id`, [bookingId, txn]))[0].id;
      await dbError(m, () => q(m, `DELETE FROM payment_exceptions WHERE id = $1`, [ex]), /not permitted|append-only|non-deletable/);
      await dbError(m, () => q(m, `UPDATE payment_exceptions SET amount_minor = 1 WHERE id = $1`, [ex]), /cannot be changed|immutable|not permitted/);
      await dbError(m, () => q(m, `UPDATE payment_exceptions SET status = 'resolved', resolution = 'accepted', resolution_note = 'n', resolved_by = $2, resolved_at = now() WHERE id = $1`, [ex, userId]), /cannot be accepted/);
      await q(m, `UPDATE payment_exceptions SET status = 'resolved', resolution = 'refunded', resolution_note = 'n', resolved_by = $2, resolved_at = now() WHERE id = $1`, [ex, userId]);
      await dbError(m, () => q(m, `UPDATE payment_exceptions SET resolution_note = 'x' WHERE id = $1`, [ex]), /final/);
      await dbError(m, () => q(m, `INSERT INTO payment_exceptions (booking_id, kind, amount_minor, currency, reason_code) VALUES ($1,'late_payment',1,'inr','X')`, [bookingId]), /currency_fmt/);
    }));

  it('serialises concurrent refund requests so the captured amount can never be exceeded', async () => {
    const setup = await ds.transaction(async (m) => {
      const f = new DbFactory(m); const c = await f.bookingChain();
      return { bookingId: c.bookingId, userId: c.userId, txn: await f.capture(await f.paymentOrder(c.bookingId, 100000), 100000) };
    });
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => ds.query(`INSERT INTO refunds (booking_id, payment_transaction_id, amount_minor, currency, reason, requested_by) VALUES ($1,$2,30000,'INR','race',$3)`, [setup.bookingId, setup.txn, setup.userId])));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    expect(Number((await ds.query(`SELECT COALESCE(SUM(amount_minor),0) s FROM refunds WHERE payment_transaction_id = $1`, [setup.txn]))[0].s)).toBeLessThanOrEqual(100000);
  });
});
