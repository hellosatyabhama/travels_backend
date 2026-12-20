import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { blocked, conflict, notFound, returnedRows } from './finance-support';
import { FinanceConfig } from './finance.config';

export type AccountType = 'platform' | 'driver' | 'fleet_partner' | 'customer';
export type JournalClassification = 'earning_recognition' | 'earning_reversal' | 'payout_completion' | 'payout_reversal' | 'adjustment';
export type EntryType = 'trip_earning' | 'commission' | 'cash_collected' | 'incentive' | 'adjustment' | 'payout' | 'refund' | 'reversal' | 'payment_received';

export interface LedgerLine {
  account: { type: AccountType; id?: string };
  direction: 'debit' | 'credit';
  amountMinor: bigint;
  entryType: EntryType;
  tripId?: string | null; bookingId?: string | null; billVersion?: number | null; description?: string | null;
}
export interface JournalInput {
  classification: JournalClassification; sourceType: string; sourceId: string; sourceEventRef?: string | null; currency: string; effectiveAt: Date;
  idempotencyKey: string; actorUserId?: string | null; lines: LedgerLine[]; reversalOfJournalId?: string | null; metadata?: Record<string, unknown>;
}

/**
 * The financial ledger writer. ONE ledger exists (financial_journals + financial_ledger_entries); there is no second one.
 *
 * Model: a payables sub-ledger. A line belongs to an account = (type, owner). For a driver or fleet-partner account a CREDIT is an amount SB Travels owes
 * them and a DEBIT reduces it (a payout); the platform account carries the mirror side. No customer receivable or revenue account is posted: that depends on the
 * merchant-of-record decision (D-FIN-01) and must not be guessed. This is an internal obligations ledger, not statutory books.
 *
 * Guarantees (enforced by PostgreSQL, not only here): every journal balances (deferred trigger), has at least two lines in one currency, lines can only be
 * added by the transaction that created the header, posted rows can never be changed or deleted, a journal can be reversed at most once and only by an exact
 * mirror, and the idempotency key is unique, so posting the same business fact twice returns the first journal.
 */
@Injectable()
export class LedgerService {
  constructor(private readonly ds: DataSource, private readonly cfg: FinanceConfig) {}

  /** Posts inside the caller's transaction (so it commits or rolls back with the business change it records). */
  async post(m: EntityManager, j: JournalInput): Promise<{ journalId: string; created: boolean }> {
    if (!this.cfg.ledgerPostingEnabled) throw blocked('FINANCE_LEDGER_POSTING_DISABLED', 'ledger posting is not enabled (FINANCE_LEDGER_POSTING_ENABLED)');
    if (!m.queryRunner?.isTransactionActive) throw new Error('ledger postings must run inside a transaction');
    if (j.lines.length < 2) throw blocked('JOURNAL_NEEDS_TWO_LINES', 'a journal needs at least two lines');
    let debit = 0n; let credit = 0n;
    for (const l of j.lines) {
      if (l.amountMinor <= 0n) throw blocked('INVALID_LINE_AMOUNT', 'every ledger line must be a positive amount');
      if (l.account.type !== 'platform' && !l.account.id) throw blocked('INVALID_ACCOUNT', `${l.account.type} lines need an owner`);
      if (l.direction === 'debit') debit += l.amountMinor; else credit += l.amountMinor;
    }
    if (debit !== credit) throw blocked('JOURNAL_UNBALANCED', `debits ${debit} and credits ${credit} differ`);

    const h = returnedRows<{ id: string }>(await m.query(
      `INSERT INTO financial_journals (classification, source_type, source_id, source_event_ref, currency, effective_at, idempotency_key, actor_user_id, reversal_of_journal_id, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb) ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`,
      [j.classification, j.sourceType, j.sourceId, j.sourceEventRef ?? null, j.currency, j.effectiveAt, j.idempotencyKey, j.actorUserId ?? null, j.reversalOfJournalId ?? null, JSON.stringify(j.metadata ?? {})]));
    if (!h.length) {
      const e = (await m.query(`SELECT id, source_type, source_id, classification FROM financial_journals WHERE idempotency_key = $1`, [j.idempotencyKey]))[0];
      if (e.source_type !== j.sourceType || e.source_id !== j.sourceId || e.classification !== j.classification) {
        throw conflict('IDEMPOTENCY_KEY_REUSED', 'the idempotency key belongs to a different financial fact');
      }
      return { journalId: e.id, created: false };
    }
    const journalId = h[0].id;
    let i = 0;
    for (const l of j.lines) {
      await m.query(
        `INSERT INTO financial_ledger_entries (journal_id, account_type, driver_id, fleet_partner_id, customer_id, entry_type, direction, amount_minor, currency, trip_id, booking_id, bill_version, dedupe_key, description)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [journalId, l.account.type, l.account.type === 'driver' ? l.account.id : null, l.account.type === 'fleet_partner' ? l.account.id : null, l.account.type === 'customer' ? l.account.id : null,
         l.entryType, l.direction, l.amountMinor.toString(), j.currency, l.tripId ?? null, l.bookingId ?? null, l.billVersion ?? null, `${j.idempotencyKey}#${i++}`, l.description?.slice(0, 300) ?? null]);
    }
    return { journalId, created: true };
  }

  /** Posts the exact mirror of an existing journal. A correction is always a reversal or an adjustment, never an edit. */
  async reverse(m: EntityManager, journalId: string, a: { classification: 'earning_reversal' | 'payout_reversal' | 'adjustment'; idempotencyKey: string; actorUserId: string | null; reason: string }): Promise<{ journalId: string; created: boolean }> {
    const o = (await m.query(`SELECT id, currency, source_type, source_id, reversal_of_journal_id FROM financial_journals WHERE id = $1`, [journalId]))[0];
    if (!o) throw notFound('journal');
    if (o.reversal_of_journal_id) throw blocked('CANNOT_REVERSE_A_REVERSAL', 'a reversal cannot itself be reversed; post an adjustment');
    const lines: any[] = await m.query(`SELECT account_type, driver_id, fleet_partner_id, customer_id, entry_type, direction, amount_minor, trip_id, booking_id, bill_version FROM financial_ledger_entries WHERE journal_id = $1 ORDER BY created_at, id`, [journalId]);
    return this.post(m, {
      classification: a.classification, sourceType: o.source_type, sourceId: o.source_id, currency: o.currency, effectiveAt: new Date(), idempotencyKey: a.idempotencyKey,
      actorUserId: a.actorUserId, reversalOfJournalId: journalId, metadata: { reason: a.reason.slice(0, 300) },
      lines: lines.map((l) => ({
        account: { type: l.account_type, id: l.driver_id ?? l.fleet_partner_id ?? l.customer_id ?? undefined }, direction: l.direction === 'debit' ? 'credit' : 'debit',
        amountMinor: BigInt(l.amount_minor), entryType: 'reversal', tripId: l.trip_id, bookingId: l.booking_id, billVersion: l.bill_version, description: `reversal of ${l.entry_type}`,
      })),
    });
  }

  /** Reproducible balance of one beneficiary account: credits - debits over posted lines (what SB Travels owes them). No mutable balance column exists. */
  async payable(type: 'driver' | 'fleet_partner', ownerId: string, currency = 'INR', m?: EntityManager): Promise<bigint> {
    const col = type === 'driver' ? 'driver_id' : 'fleet_partner_id';
    const r = await (m ?? this.ds).query(`SELECT COALESCE(sum(CASE direction WHEN 'credit' THEN amount_minor ELSE -amount_minor END), 0)::text AS b FROM financial_ledger_entries WHERE account_type = $1 AND ${col} = $2 AND currency = $3`, [type, ownerId, currency]);
    return BigInt(r[0].b);
  }
}
