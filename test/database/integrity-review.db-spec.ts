import { DataSource } from 'typeorm';
import { createTestDataSource } from './support/test-db';
import { dbError, inTx, q } from './support/helpers';
import { DbFactory, sha256 } from '../../src/database/factories/db-factory';

const H = 3_600_000;
const at = (h: number) => new Date(Date.now() + h * H).toISOString();

/**
 * Pre-Phase-9 review of financial and inventory failure scenarios.
 * Layers are labelled: [DB] enforced by constraint/trigger/function on every writer,
 * [TX] holds only if the service performs the steps in one transaction.
 */
const header = (m: any, id: string, cur = 'INR') => m.query(`INSERT INTO financial_journals (id, classification, source_type, source_id, currency, effective_at, idempotency_key) VALUES ($1,'adjustment','test',$1,$2,now(),$3)`, [id, cur, `t-${id}`]);

describe('financial and inventory failure scenarios', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  const pool = async (m: any, f: DbFactory, units: number, categoryCode: string) => {
    const area = await f.serviceArea();
    const cat = await f.category(categoryCode);
    await q(m, `INSERT INTO inventory_pools (service_area_id, vehicle_category_id, sellable_units) VALUES ($1,$2,$3)`, [area, cat, units]);
    return { area, cat };
  };
  const hold = (m: any, booking: string, area: string, cat: string, s: number, e: number, changeRequest: string | null = null) =>
    q(m, `SELECT fn_allocate_inventory_hold($1,$2,$3,1,$4,$5,now() + interval '1 hour',$6) AS id`, [booking, area, cat, at(s), at(e), changeRequest]).then((r: any[]) => r[0].id as string);

  describe('payment allocations', () => {
    it('[DB] allows one allocation per capture and never above the captured amount', () =>
      inTx(ds, async (m, f) => {
        const a = await f.bookingChain();
        const b = await f.bookingChain();
        const txn = await f.capture(await f.paymentOrder(a.bookingId), 100000);
        const alloc = (booking: string, amount: number) =>
          q(m, `INSERT INTO payment_allocations (payment_transaction_id, booking_id, allocation_type, amount_minor) VALUES ($1,$2,'advance',$3)`, [txn, booking, amount]);
        await dbError(m, () => alloc(a.bookingId, 100001), /exceeds transaction amount 100000/);
        await alloc(a.bookingId, 60000);
        // a second allocation, even to another booking, is rejected: a capture pays exactly one booking (since Phase 14 the payment-order booking guard fires first; uniqueness remains the backstop)
        await dbError(m, () => alloc(b.bookingId, 40000), /differs from the booking of the payment order|uq_payment_allocations_payment_transaction_id/);
      }));

    it('[DB] lets exactly one of several concurrent allocations succeed', async () => {
      const setup = await ds.transaction(async (m) => {
        const f = new DbFactory(m);
        const a = await f.bookingChain();
        const b = await f.bookingChain();
        const txn = await f.capture(await f.paymentOrder(a.bookingId), 100000);
        return { a: a.bookingId, b: b.bookingId, txn };
      });
      const run = (booking: string) =>
        ds.query(`INSERT INTO payment_allocations (payment_transaction_id, booking_id, allocation_type, amount_minor) VALUES ($1,$2,'advance',60000)`, [setup.txn, booking]);
      const results = await Promise.allSettled([run(setup.a), run(setup.b), run(setup.a), run(setup.b)]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    });
  });

  describe('duplicate provider references', () => {
    it('[DB] rejects a second webhook event with the same provider event id', () =>
      inTx(ds, async (m) => {
        const ins = () =>
          q(m, `INSERT INTO webhook_events (provider, event_id, event_type, signature_valid, payload) VALUES ('testpay','evt_1','payment.captured', true, '{}')`);
        await ins();
        await dbError(m, ins, /uq_webhook_events_provider_event/);
      }));

    it('[DB] rejects the same provider transaction id for two payment transactions', () =>
      inTx(ds, async (m, f) => {
        const { bookingId } = await f.bookingChain();
        const order = await f.paymentOrder(bookingId);
        await f.capture(order, 100, 'txn_same');
        await dbError(m, () => f.capture(order, 100, 'txn_same'), /uq_payment_transactions_provider_transaction/);
      }));
  });

  describe('inventory lifecycle', () => {
    it('[DB] stops counting a released reservation so capacity is available again', () =>
      inTx(ds, async (m, f) => {
        const { area, cat } = await pool(m, f, 1, 'SEATER_12');
        const a = await f.bookingChain();
        const b = await f.bookingChain();
        const h = await hold(m, a.bookingId, area, cat, 10, 20);
        await q(m, `SELECT fn_convert_hold_to_reservation($1)`, [h]);
        await dbError(m, () => hold(m, b.bookingId, area, cat, 12, 14), /inventory exhausted/);
        await q(m, `UPDATE inventory_reservations SET status = 'released', released_at = now() WHERE booking_id = $1`, [a.bookingId]);
        await expect(hold(m, b.bookingId, area, cat, 12, 14)).resolves.toBeDefined();
      }));

    it('[TX] rolls back an allocation with its transaction: no hold remains and capacity is free', async () => {
      const setup = await ds.transaction(async (m) => {
        const f = new DbFactory(m);
        const { area, cat } = await pool(m, f, 1, 'SEATER_16');
        return { area, cat, booking: (await f.bookingChain()).bookingId, other: (await f.bookingChain()).bookingId };
      });
      await expect(
        ds.transaction(async (m) => {
          await hold(m, setup.booking, setup.area, setup.cat, 30, 40);
          throw new Error('payment failed');
        }),
      ).rejects.toThrow('payment failed');
      const n = await ds.query(`SELECT count(*)::int n FROM inventory_holds WHERE service_area_id = $1`, [setup.area]);
      expect(n[0].n).toBe(0);
      await expect(ds.transaction((m) => hold(m, setup.other, setup.area, setup.cat, 30, 40))).resolves.toBeDefined();
    });

    it('[TX] keeps the original reservation when a replacement hold fails, and swaps it only on confirmation', () =>
      inTx(ds, async (m, f) => {
        const { area, cat } = await pool(m, f, 1, 'SEATER_10');
        const original = await f.bookingChain();
        const blocker = await f.bookingChain();
        const originalHold = await hold(m, original.bookingId, area, cat, 10, 20);
        await q(m, `SELECT fn_convert_hold_to_reservation($1)`, [originalHold]);
        const cr = (await q(m, `INSERT INTO booking_change_requests (booking_id, requested_by, requested_by_type, change_type) VALUES ($1,$2,'customer','reschedule') RETURNING id`, [original.bookingId, original.userId]))[0].id;

        // a different booking occupies the requested new window (50-60)
        const blockerHold = await hold(m, blocker.bookingId, area, cat, 50, 60);
        await q(m, `SELECT fn_convert_hold_to_reservation($1)`, [blockerHold]);

        // failed replacement (new window 50-60 is full) must not disturb the original
        await dbError(m, () => hold(m, original.bookingId, area, cat, 50, 60, cr), /inventory exhausted/);
        const orig = await q(m, `SELECT status FROM inventory_reservations WHERE booking_id = $1`, [original.bookingId]);
        expect(orig).toEqual([{ status: 'confirmed' }]);

        // successful replacement: both windows are protected until the swap commits
        const replacement = await hold(m, original.bookingId, area, cat, 70, 80, cr);
        await dbError(m, () => hold(m, blocker.bookingId, area, cat, 10, 20), /inventory exhausted/);
        // confirmation (one transaction): release the original, convert the replacement
        await q(m, `UPDATE inventory_reservations SET status = 'released', released_at = now() WHERE booking_id = $1 AND status = 'confirmed'`, [original.bookingId]);
        await q(m, `SELECT fn_convert_hold_to_reservation($1)`, [replacement]);
        const now = await q(m, `SELECT status, starts_at FROM inventory_reservations WHERE booking_id = $1 ORDER BY created_at`, [original.bookingId]);
        expect(now.map((r: any) => r.status)).toEqual(['released', 'confirmed']);
        await expect(hold(m, blocker.bookingId, area, cat, 10, 20)).resolves.toBeDefined(); // old window is free again
      }));

    it('[DB] allows only one active hold and one confirmed reservation per booking, so a swap must release the original first', () =>
      inTx(ds, async (m, f) => {
        const { area, cat } = await pool(m, f, 2, 'SEATER_6');
        const a = await f.bookingChain();
        const h1 = await hold(m, a.bookingId, area, cat, 10, 20);
        await dbError(m, () => hold(m, a.bookingId, area, cat, 30, 40), /uq_inventory_holds_one_active_per_booking_change/);
        await q(m, `SELECT fn_convert_hold_to_reservation($1)`, [h1]);
        const cr = (await q(m, `INSERT INTO booking_change_requests (booking_id, requested_by, requested_by_type, change_type) VALUES ($1,$2,'customer','reschedule') RETURNING id`, [a.bookingId, a.userId]))[0].id;
        const h2 = await hold(m, a.bookingId, area, cat, 30, 40, cr);
        await dbError(m, () => q(m, `SELECT fn_convert_hold_to_reservation($1)`, [h2]), /uq_inventory_reservations_one_confirmed_per_booking/);
      }));
  });

  describe('financial snapshots and journals', () => {
    it('[DB] keeps policy snapshots and fare components immutable once written', () =>
      inTx(ds, async (m, f) => {
        const chain = await f.bookingChain();
        await q(m, `INSERT INTO booking_policy_snapshots (booking_id, policy_version_id, policy_type, snapshot) VALUES ($1,$2,'cancellation','{"rule":"x"}')`, [chain.bookingId, chain.quote.policyVersionId]);
        await dbError(m, () => q(m, `UPDATE booking_policy_snapshots SET snapshot = '{}' WHERE booking_id = $1`, [chain.bookingId]), /not permitted|append-only/);
        await dbError(m, () => q(m, `UPDATE bookings SET subtotal_minor = 1 WHERE id = $1`, [chain.bookingId]), /immutable/);
        await dbError(m, () => q(m, `DELETE FROM booking_fare_components WHERE booking_id = $1`, [chain.bookingId]), /not permitted|append-only/);
      }));

    it('[DB] rejects a line in a different currency than its journal', () =>
      inTx(ds, async (m) => {
        const journal = (await q(m, `SELECT gen_random_uuid() AS id`))[0].id;
        await header(m, journal);
        await expect(q(m, `INSERT INTO financial_ledger_entries (journal_id, account_type, entry_type, direction, amount_minor, currency, dedupe_key) VALUES ($1,'platform','adjustment','credit',100,'USD',$2)`, [journal, `${journal}-b`])).rejects.toThrow(/currency differs/);
      }));

    it('[DB] stores amounts above 2^53 exactly', () =>
      inTx(ds, async (m, f) => {
        const { bookingId } = await f.bookingChain();
        const order = (await q(m, `INSERT INTO payment_orders (booking_id, purpose, amount_minor, currency, provider, provider_order_id) VALUES ($1,'full',9007199254740993,'INR','testpay',$2) RETURNING amount_minor::text a`, [bookingId, sha256(bookingId).slice(0, 12)]))[0];
        expect(order.a).toBe('9007199254740993');
      }));
  });
});
