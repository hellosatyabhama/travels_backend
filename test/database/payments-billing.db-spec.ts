import { DataSource } from 'typeorm';
import { createTestDataSource } from './support/test-db';
import { dbError, inTx, q } from './support/helpers';
import { DbFactory } from '../../src/database/factories/db-factory';

const header = (m: any, id: string, cur = 'INR') => m.query(`INSERT INTO financial_journals (id, classification, source_type, source_id, currency, effective_at, idempotency_key) VALUES ($1,'adjustment','test',$1,$2,now(),$3)`, [id, cur, `t-${id}`]);

describe('payments, refunds and billing invariants', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  it('stores money as bigint minor units and returns them as native bigint through the ORM', () =>
    inTx(ds, async (m, f) => {
      const { bookingId } = await f.bookingChain();
      const order = await f.paymentOrder(bookingId, 9_007_199_254_740_993n as unknown as number);
      const row = await q(m, `SELECT amount_minor::text AS a FROM payment_orders WHERE id = $1`, [order]);
      expect(row[0].a).toBe('9007199254740993');
    }));

  it('rejects zero or negative payment amounts and duplicate provider transactions', () =>
    inTx(ds, async (m, f) => {
      const { bookingId } = await f.bookingChain();
      const order = await f.paymentOrder(bookingId);
      await dbError(m, () => f.capture(order, 0), /ck_/);
      await dbError(m, () => f.capture(order, -5), /ck_/);
      await f.capture(order, 1000, 'txn_dup');
      await dbError(m, () => f.capture(order, 1000, 'txn_dup'), /uq_payment_transactions/);
    }));

  it('allocates only succeeded captures and never above the captured amount', () =>
    inTx(ds, async (m, f) => {
      const { bookingId } = await f.bookingChain();
      const order = await f.paymentOrder(bookingId);
      const txn = await f.capture(order, 105000);
      const alloc = (amount: number, id = txn) =>
        q(m, `INSERT INTO payment_allocations (payment_transaction_id, booking_id, allocation_type, amount_minor) VALUES ($1,$2,'full',$3)`, [id, bookingId, amount]);
      await dbError(m, () => alloc(105001), /exceeds transaction amount/);
      await alloc(105000);
      const pending = (await q(m, `INSERT INTO payment_transactions (payment_order_id, direction, transaction_type, amount_minor, currency, status, provider, provider_transaction_id)
         VALUES ($1,'inbound','capture',100,'INR','pending','testpay','p_1') RETURNING id`, [order]))[0].id;
      await dbError(m, () => alloc(100, pending), /only succeeded inbound captures/);
    }));

  it('keeps allocations append-only', () =>
    inTx(ds, async (m, f) => {
      const { bookingId } = await f.bookingChain();
      const txn = await f.capture(await f.paymentOrder(bookingId), 1000);
      const id = (await q(m, `INSERT INTO payment_allocations (payment_transaction_id, booking_id, allocation_type, amount_minor) VALUES ($1,$2,'advance',500) RETURNING id`, [txn, bookingId]))[0].id;
      await dbError(m, () => q(m, `UPDATE payment_allocations SET amount_minor = 1 WHERE id = $1`, [id]), /not permitted|append-only/);
      await dbError(m, () => q(m, `DELETE FROM payment_allocations WHERE id = $1`, [id]), /not permitted|append-only/);
    }));

  it('limits cumulative refunds to the captured amount, ignoring rejected ones', () =>
    inTx(ds, async (m, f) => {
      const { bookingId, userId } = await f.bookingChain();
      const txn = await f.capture(await f.paymentOrder(bookingId), 100000);
      const refund = (amount: number, status = 'requested') =>
        q(m, `INSERT INTO refunds (booking_id, payment_transaction_id, amount_minor, currency, reason, status, requested_by) VALUES ($1,$2,$3,'INR','test',$4,$5) RETURNING id`, [bookingId, txn, amount, status, userId]);
      await refund(60000);
      await dbError(m, () => refund(40001), /would exceed captured amount/);
      await refund(40000);
      await dbError(m, () => refund(1), /would exceed/);
      await expect(refund(99999, 'rejected')).resolves.toBeDefined();
    }));

  it('refuses refunds against non-capture or failed source transactions', () =>
    inTx(ds, async (m, f) => {
      const { bookingId, userId } = await f.bookingChain();
      const order = await f.paymentOrder(bookingId);
      const failed = (await q(m, `INSERT INTO payment_transactions (payment_order_id, direction, transaction_type, amount_minor, currency, status, provider, provider_transaction_id)
        VALUES ($1,'inbound','capture',1000,'INR','failed','testpay','f_1') RETURNING id`, [order]))[0].id;
      await dbError(m, () => q(m, `INSERT INTO refunds (booking_id, payment_transaction_id, amount_minor, currency, reason, requested_by) VALUES ($1,$2,10,'INR','x',$3)`, [bookingId, failed, userId]), /not a succeeded capture/);
    }));

  it('serialises concurrent refunds so the captured amount can never be exceeded', async () => {
    const setup = await ds.transaction(async (m) => {
      const f = new DbFactory(m);
      const { bookingId, userId } = await f.bookingChain();
      const txn = await f.capture(await f.paymentOrder(bookingId), 100000);
      return { bookingId, userId, txn };
    });
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () =>
        ds.query(`INSERT INTO refunds (booking_id, payment_transaction_id, amount_minor, currency, reason, requested_by) VALUES ($1,$2,30000,'INR','race',$3)`, [setup.bookingId, setup.txn, setup.userId]),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    const sum = await ds.query(`SELECT SUM(amount_minor)::bigint AS s FROM refunds WHERE payment_transaction_id = $1`, [setup.txn]);
    expect(BigInt(sum[0].s)).toBeLessThanOrEqual(100000n);
  });

  it('rejects unbalanced ledger journals at commit and accepts balanced ones', () =>
    inTx(ds, async (m) => {
      const journal = (await q(m, `SELECT gen_random_uuid() AS id`))[0].id;
      await header(m, journal);
      const entry = (dir: string, amount: number, key: string) =>
        q(m, `INSERT INTO financial_ledger_entries (journal_id, account_type, entry_type, direction, amount_minor, dedupe_key) VALUES ($1,'platform','adjustment',$2,$3,$4)`, [journal, dir, amount, key]);
      await entry('debit', 1000, `${journal}-1`);
      await entry('credit', 900, `${journal}-2`);
      await expect(q(m, `SET CONSTRAINTS ALL IMMEDIATE`)).rejects.toThrow(/unbalanced by 100/);
    }));

  it('commits a balanced journal and enforces entry deduplication keys', async () => {
    const journal = (await ds.query(`SELECT gen_random_uuid() AS id`))[0].id;
    await ds.transaction(async (m) => {
      await header(m, journal);
      await m.query(`INSERT INTO financial_ledger_entries (journal_id, account_type, entry_type, direction, amount_minor, dedupe_key) VALUES ($1,'platform','adjustment','debit',500,$2)`, [journal, `${journal}-d`]);
      await m.query(`INSERT INTO financial_ledger_entries (journal_id, account_type, entry_type, direction, amount_minor, dedupe_key) VALUES ($1,'platform','adjustment','credit',500,$2)`, [journal, `${journal}-c`]);
    });
    // a committed journal can no longer be extended at all (another transaction), and a repeated dedupe key is refused inside the creating transaction
    await expect(
      ds.query(`INSERT INTO financial_ledger_entries (journal_id, account_type, entry_type, direction, amount_minor, dedupe_key) VALUES ($1,'platform','adjustment','debit',1,$2)`, [journal, `${journal}-x`]),
    ).rejects.toThrow(/only be added by the transaction that created the journal/);
    const j2 = (await ds.query(`SELECT gen_random_uuid() AS id`))[0].id;
    await expect(ds.transaction(async (m) => {
      await header(m, j2);
      await m.query(`INSERT INTO financial_ledger_entries (journal_id, account_type, entry_type, direction, amount_minor, dedupe_key) VALUES ($1,'platform','adjustment','debit',5,$2)`, [j2, `${j2}-d`]);
      await m.query(`INSERT INTO financial_ledger_entries (journal_id, account_type, entry_type, direction, amount_minor, dedupe_key) VALUES ($1,'platform','adjustment','debit',5,$2)`, [j2, `${j2}-d`]);
    })).rejects.toThrow(/uq_financial_ledger_entries|dedupe/);
  });

  it('issues unique, gap-free invoice numbers under heavy concurrency within a series and financial year', async () => {
    const series = `T${Math.floor(Math.random() * 1e6)}`;
    await ds.query(
      `INSERT INTO invoice_sequences (series_code, financial_year, prefix, next_value) VALUES ($1,'2026-27',$2,1)`,
      [series, `${series}/`],
    ).catch(async () => {
      // fall back to whatever columns the sequence table exposes
      throw new Error('invoice_sequences insert failed: adjust test to the sequence table definition');
    });
    const N = 25;
    const out = await Promise.all(
      Array.from({ length: N }, () => ds.transaction((m) => m.query(`SELECT * FROM fn_next_invoice_number($1, '2026-27')`, [series]))),
    );
    const values = out.map((r) => Number(r[0].sequence_value)).sort((a, b) => a - b);
    expect(new Set(values).size).toBe(N);
    expect(values[0]).toBe(1);
    expect(values[N - 1]).toBe(N);
    expect(out[0][0].formatted_number).toContain(series);
  });

  it('rolls back a consumed invoice number when its transaction aborts (no gaps)', async () => {
    const series = `R${Math.floor(Math.random() * 1e6)}`;
    await ds.query(`INSERT INTO invoice_sequences (series_code, financial_year, prefix, next_value) VALUES ($1,'2026-27',$2,1)`, [series, `${series}/`]);
    await ds.transaction((m) => m.query(`SELECT * FROM fn_next_invoice_number($1,'2026-27')`, [series]));
    await expect(
      ds.transaction(async (m) => {
        await m.query(`SELECT * FROM fn_next_invoice_number($1,'2026-27')`, [series]);
        throw new Error('abort');
      }),
    ).rejects.toThrow('abort');
    const next = await ds.transaction((m) => m.query(`SELECT * FROM fn_next_invoice_number($1,'2026-27')`, [series]));
    expect(Number(next[0].sequence_value)).toBe(2);
  });
});
