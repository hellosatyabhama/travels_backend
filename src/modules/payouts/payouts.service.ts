import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { auditFinance, blocked, conflict, forbidden, FINANCE_EVENTS, FinanceEvents, FinanceExceptions, notFound, requirePayoutLimits, returnedRows } from '../finance/finance-support';
import { FinanceConfig } from '../finance/finance.config';
import { LedgerService } from '../finance/ledger.service';
import { minorStr } from '../finance/money';
import { DestinationsService, Owner } from './destinations.service';
import { callWithTimeout, PayoutOutcome, PayoutProviderRegistry } from './provider/payout-provider';

const COLS = `p.id, p.payout_reference AS reference, p.settlement_id AS "settlementId", p.payout_account_id AS "payoutAccountId", p.amount_minor::text AS "amountMinor", p.currency, p.status, p.attempt_count AS "attemptCount",
  p.provider, p.provider_reference AS "providerReference", p.failure_reason AS "failureReason", p.destination_snapshot AS destination, p.created_at AS "createdAt", p.approved_at AS "approvedAt", p.completed_at AS "completedAt", p.unknown_since AS "unknownSince"`;
type Status = 'draft' | 'under_review' | 'approved' | 'submitted' | 'processing' | 'processing_unknown' | 'reconciliation_required' | 'completed' | 'failed' | 'cancelled' | 'rejected';

/**
 * Payout workflow and processor.
 *
 *   draft -> (under_review) -> approved -> submitted -> processing -> completed | failed | processing_unknown -> reconciliation_required -> completed | failed
 *
 * Separation of duties: the requester can neither review nor approve (database CHECKs). Funds are RESERVED when the payout is created: its payout_items sit on the
 * "included" partial unique index, so an earning can be in one live payout only, and the amount always equals the approved settlement (database trigger).
 * The provider is called OUTSIDE any database transaction. Completion is FENCED on (status = processing, attempt_count = the claimer's attempt): a stale worker can never
 * overwrite a newer result. Anything that might have reached the provider and whose answer is not known becomes processing_unknown and is NEVER retried automatically: it
 * is resolved by asking the provider with the same idempotency key, or by an authorised person.
 */
@Injectable()
export class PayoutsService {
  private readonly log = new Logger(PayoutsService.name);
  constructor(
    private readonly ds: DataSource, private readonly cfg: FinanceConfig, private readonly providers: PayoutProviderRegistry, private readonly destinations: DestinationsService,
    private readonly ledger: LedgerService, private readonly events: FinanceEvents, private readonly exceptions: FinanceExceptions,
  ) {}

  // ---------------------------------------------------------------- creation (reservation)
  async create(actor: string, d: { settlementId: string; payoutAccountId: string }, opts: { owner?: Owner; requestId: string | null }) {
    if (opts.owner && !this.cfg.selfPayoutRequestsEnabled) throw blocked('SELF_PAYOUT_REQUESTS_DISABLED', 'payout requests by beneficiaries are not enabled (FINANCE_SELF_PAYOUT_REQUESTS_ENABLED, D-FIN-26)');
    const { min, max } = requirePayoutLimits(this.cfg);
    return this.ds.transaction(async (m) => {
      const s = (await m.query(`SELECT id, status, driver_id, fleet_partner_id, total_minor, currency FROM settlements WHERE id = $1 FOR UPDATE`, [d.settlementId]))[0];
      if (!s || (opts.owner && (opts.owner.kind === 'driver' ? s.driver_id : s.fleet_partner_id) !== opts.owner.id)) throw notFound('settlement');
      if (s.status !== 'approved') throw blocked('SETTLEMENT_NOT_APPROVED', `the settlement is ${s.status}`);
      const a = (await m.query(`SELECT id, status, driver_id, fleet_partner_id, account_type, account_holder_name, bank_name, ifsc, account_last4 FROM payout_accounts WHERE id = $1 AND deleted_at IS NULL FOR SHARE`, [d.payoutAccountId]))[0];
      if (!a || (a.driver_id ?? null) !== (s.driver_id ?? null) || (a.fleet_partner_id ?? null) !== (s.fleet_partner_id ?? null)) throw notFound('payout destination');
      if (a.status !== 'verified') throw blocked('DESTINATION_NOT_VERIFIED', `the destination is ${a.status}`);
      const amount = BigInt(s.total_minor);
      if (amount > max) throw blocked('ABOVE_MAXIMUM_PAYOUT', 'the amount is above the configured maximum payout');
      if (amount < min) throw blocked('BELOW_MINIMUM_PAYOUT', 'the amount is below the configured minimum payout');
      const ref = (await m.query(`SELECT fn_generate_reference('PO', 10) AS r`))[0].r as string;
      const snapshot = { type: a.account_type, holderName: a.account_holder_name, bankName: a.bank_name, ifsc: a.ifsc, last4: a.account_last4 };
      let p: { id: string };
      try {
        p = (await m.query(`INSERT INTO payouts (payout_reference, payout_account_id, amount_minor, currency, status, requested_by, settlement_id, destination_snapshot, idempotency_key) VALUES ($1,$2,$3,$4,'draft',$5,$6,$7::jsonb,$8) RETURNING id`,
          [ref, a.id, amount.toString(), s.currency, actor, s.id, JSON.stringify(snapshot), `sb-payout-${ref}`]))[0];
      } catch (e: any) { if (/uq_payouts_one_live_per_settlement/.test(String(e?.message))) throw conflict('PAYOUT_EXISTS', 'the settlement already has a live payout'); throw e; }
      // the reservation: every settled earning becomes "included" in this payout (one live payout per earning, enforced by a partial unique index)
      await m.query(
        `INSERT INTO payout_items (payout_id, driver_earning_id, fleet_partner_earning_id, amount_minor)
         SELECT $1, driver_earning_id, fleet_partner_earning_id, amount_minor FROM settlement_items WHERE settlement_id = $2 AND status = 'active'`, [p.id, s.id]);
      await this.history(m, p.id, null, 'draft', actor, 'created');
      await auditFinance(m, { actorUserId: actor, action: 'payout.requested', entityType: 'payout', entityId: p.id, after: { status: 'draft', amountMinor: minorStr(amount), settlementId: s.id }, requestId: opts.requestId });
      await this.events.publish(m, FINANCE_EVENTS.payoutRequested, 'payout', p.id, { status: 'draft' });
      return { id: p.id, reference: ref, status: 'draft' as Status, amountMinor: minorStr(amount) };
    });
  }

  // ---------------------------------------------------------------- approval workflow
  async review(actor: string, id: string, requestId: string | null) {
    return this.move(actor, id, ['draft'], 'under_review', { sets: ', reviewed_by = $3, reviewed_at = now()', args: [actor], forbidRequester: true, action: 'payout.reviewed', requestId });
  }
  async approve(actor: string, id: string, requestId: string | null) {
    const r = await this.move(actor, id, ['draft', 'under_review'], 'approved', { sets: ', approved_by = $3, approved_at = now()', args: [actor], forbidRequester: true, action: 'payout.approved', requestId, event: FINANCE_EVENTS.payoutApproved });
    return r;
  }
  async reject(actor: string, id: string, reason: string, requestId: string | null) { return this.move(actor, id, ['draft', 'under_review'], 'rejected', { reason, sets: ', failure_reason = $3', args: ['REJECTED'], action: 'payout.rejected', requestId }); }
  async cancel(actor: string, id: string, reason: string, requestId: string | null) { return this.move(actor, id, ['draft', 'under_review', 'approved', 'submitted'], 'cancelled', { reason, sets: ', failure_reason = $3', args: ['CANCELLED'], action: 'payout.cancelled', requestId }); }
  /** approved -> submitted: queues it for the processor. Needs processing to be enabled AND a provider that can send. */
  async submit(actor: string, id: string, requestId: string | null) {
    if (!this.cfg.payoutProcessingEnabled) throw blocked('PAYOUT_PROCESSING_DISABLED', 'payout processing is not enabled (PAYOUT_PROCESSING_ENABLED)');
    if (!this.providers.current().isAvailable()) throw blocked('PAYOUT_PROVIDER_UNCONFIGURED', 'no payout provider is configured (PAYOUT_PROVIDER, D-FIN-24)');
    requirePayoutLimits(this.cfg);
    // a payout that predates the settlement model has no settlement (nothing is reserved for it) and no provider idempotency key: it can never be sent
    const lp = (await this.ds.query(`SELECT settlement_id, idempotency_key FROM payouts WHERE id = $1`, [id]))[0];
    if (lp && (!lp.settlement_id || !lp.idempotency_key)) throw blocked('LEGACY_PAYOUT_UNSUPPORTED', 'this payout has no settlement or idempotency key (created before the settlement model) and cannot be submitted; cancel it');
    return this.move(actor, id, ['approved'], 'submitted', { sets: '', args: [], action: 'payout.submitted', requestId });
  }

  private async move(actor: string, id: string, from: Status[], to: Status, o: { reason?: string; sets: string; args: unknown[]; forbidRequester?: boolean; action: string; requestId: string | null; event?: (typeof FINANCE_EVENTS)[keyof typeof FINANCE_EVENTS] }) {
    return this.ds.transaction(async (m) => {
      const p = (await m.query(`SELECT id, status, requested_by FROM payouts WHERE id = $1 FOR UPDATE`, [id]))[0];
      if (!p) throw notFound('payout');
      if (o.forbidRequester && p.requested_by === actor) throw forbidden('MAKER_CHECKER', 'the person who requested a payout cannot review or approve it');
      if (!from.includes(p.status)) throw conflict('PAYOUT_STATE', `the payout is ${p.status}`);
      await m.query(`UPDATE payouts SET status = $2${o.sets} WHERE id = $1`, [id, to, ...o.args]);
      await this.history(m, id, p.status, to, actor, o.reason ?? null);
      await auditFinance(m, { actorUserId: actor, action: o.action, entityType: 'payout', entityId: id, before: { status: p.status }, after: { status: to }, reason: o.reason ?? null, requestId: o.requestId });
      if (o.event) await this.events.publish(m, o.event, 'payout', id, { status: to });
      return { id, status: to };
    });
  }
  private async history(m: EntityManager, payoutId: string, from: string | null, to: string, actor: string | null, reason: string | null) {
    await m.query(`INSERT INTO payout_status_history (payout_id, from_status, to_status, actor_user_id, reason) VALUES ($1,$2,$3,$4,$5)`, [payoutId, from, to, actor, reason?.slice(0, 300) ?? null]);
  }

  // ---------------------------------------------------------------- processing
  /** Claims, calls the provider OUTSIDE a transaction and records the fenced result. Returns what happened; never throws for a provider outcome. */
  async processOne(id: string): Promise<{ result: 'completed' | 'failed' | 'accepted' | 'retry' | 'unknown' | 'stale' | 'skipped'; reason?: string }> {
    if (!this.cfg.payoutProcessingEnabled) throw blocked('PAYOUT_PROCESSING_DISABLED', 'payout processing is not enabled (PAYOUT_PROCESSING_ENABLED)');
    const provider = this.providers.current();
    if (!provider.isAvailable()) throw blocked('PAYOUT_PROVIDER_UNCONFIGURED', 'no payout provider is configured (PAYOUT_PROVIDER, D-FIN-24)');
    requirePayoutLimits(this.cfg); // before the claim: nothing moves out without configured limits
    const claim = await this.ds.transaction(async (m) => {
      const p = (await m.query(
        `SELECT p.id, p.payout_reference, p.idempotency_key, p.amount_minor, p.currency, p.payout_account_id, p.attempt_count, a.status AS account_status, s.status AS settlement_status, p.settlement_id
           FROM payouts p JOIN payout_accounts a ON a.id = p.payout_account_id LEFT JOIN settlements s ON s.id = p.settlement_id
          WHERE p.id = $1 AND p.status = 'submitted' FOR UPDATE OF p SKIP LOCKED`, [id]))[0];
      if (!p) return null;
      // eligibility is re-checked immediately before the provider is called
      if (p.account_status !== 'verified' || (p.settlement_id && p.settlement_status !== 'approved')) return { skip: 'RECIPIENT_NO_LONGER_ELIGIBLE' as const };
      if (!p.settlement_id || !p.idempotency_key) return { skip: 'LEGACY_PAYOUT_UNSUPPORTED' as const }; // never call a provider without a reservation and a stable key
      if (p.attempt_count >= this.cfg.payoutMaxAttempts) return { skip: 'ATTEMPTS_EXHAUSTED' as const };
      const u = returnedRows<{ attempt_count: number }>(await m.query(`UPDATE payouts SET status = 'processing', attempt_count = attempt_count + 1, locked_until = now() + make_interval(secs => $2), provider = $3 WHERE id = $1 AND status = 'submitted' RETURNING attempt_count`, [id, this.cfg.payoutLeaseSeconds, provider.name]));
      if (!u.length) return null;
      await this.history(m, id, 'submitted', 'processing', null, `attempt ${u[0].attempt_count}`);
      return { p, attempt: u[0].attempt_count as number };
    });
    if (!claim) return { result: 'stale', reason: 'not claimable (taken by another worker or not submitted)' };
    if ('skip' in claim) return { result: 'skipped', reason: claim.skip };
    const { p, attempt } = claim;

    const dest = await this.destinations.revealForPayout(p.payout_account_id);
    const outcome: PayoutOutcome = await callWithTimeout(this.cfg.payoutProviderTimeoutMs,
      (signal) => provider.initiate({ payoutReference: p.payout_reference, idempotencyKey: p.idempotency_key, amountMinor: BigInt(p.amount_minor), currency: p.currency, destination: dest }, signal),
      () => ({ outcome: 'unknown', code: 'PROVIDER_TIMEOUT_OR_ERROR' }));
    return this.record(id, attempt, provider.name, outcome);
  }

  /** Writes a provider outcome. FENCED: only the holder of this attempt of a still-processing payout can write it. */
  private async record(id: string, attempt: number, provider: string, o: PayoutOutcome): Promise<{ result: 'completed' | 'failed' | 'accepted' | 'retry' | 'unknown' | 'stale'; reason?: string }> {
    try {
      return await this.ds.transaction(async (m) => {
        const cur = (await m.query(`SELECT id, status, attempt_count FROM payouts WHERE id = $1 FOR UPDATE`, [id]))[0];
        if (!cur || cur.status !== 'processing' || cur.attempt_count !== attempt) return { result: 'stale' as const, reason: 'the payout moved on; this result is discarded' };
        switch (o.outcome) {
          case 'succeeded': await this.complete(m, id, 'processing', provider, o.providerReference, o.utr ?? null, null); return { result: 'completed' as const };
          case 'failed': await this.fail(m, id, 'processing', provider, o.code, null); return { result: 'failed' as const, reason: o.code };
          case 'accepted':
            await m.query(`UPDATE payouts SET provider_reference = $2, locked_until = now() + make_interval(secs => $3) WHERE id = $1`, [id, o.providerReference, this.cfg.payoutLeaseSeconds]);
            return { result: 'accepted' as const };
          case 'retryable':
            if (attempt >= this.cfg.payoutMaxAttempts) { await this.fail(m, id, 'processing', provider, `RETRIES_EXHAUSTED:${o.code}`, null); return { result: 'failed' as const, reason: 'RETRIES_EXHAUSTED' }; }
            await m.query(`UPDATE payouts SET status = 'submitted', locked_until = NULL WHERE id = $1`, [id]);
            await this.history(m, id, 'processing', 'submitted', null, `retryable: ${o.code}`);
            return { result: 'retry' as const, reason: o.code };
          default:
            await m.query(`UPDATE payouts SET status = 'processing_unknown', unknown_since = now(), locked_until = NULL WHERE id = $1`, [id]);
            await this.history(m, id, 'processing', 'processing_unknown', null, o.code);
            await this.exceptions.raise({ type: 'unknown_provider_outcome', dedupeKey: `payout-unknown:${id}`, summary: 'A payout may have reached the provider but its outcome is not known. It will not be retried automatically.', sourceType: 'payout', sourceId: id }, m);
            return { result: 'unknown' as const, reason: o.code };
        }
      });
    } catch (e) {
      // The provider may have accepted but we could not record it. The row stays 'processing' with an expiring lease: sweepStale() moves it to processing_unknown and the
      // provider is asked with the SAME idempotency key. It is never sent again blindly.
      this.log.error(`recording the outcome of payout ${id} failed (${(e as Error).message?.slice(0, 120)}); it will be reconciled`);
      return { result: 'unknown', reason: 'RECORD_FAILED' };
    }
  }

  /** processing with an expired lease -> processing_unknown (the worker died or the answer was lost). Returns how many. */
  async sweepStale(): Promise<number> {
    const rows = returnedRows<{ id: string }>(await this.ds.query(`UPDATE payouts SET status = 'processing_unknown', unknown_since = now(), locked_until = NULL WHERE status = 'processing' AND locked_until < now() RETURNING id`));
    for (const r of rows) {
      await this.ds.query(`INSERT INTO payout_status_history (payout_id, from_status, to_status, reason) VALUES ($1,'processing','processing_unknown','lease expired')`, [r.id]);
      await this.exceptions.raise({ type: 'unknown_provider_outcome', dedupeKey: `payout-unknown:${r.id}`, summary: 'A payout was being processed when its lease expired. It will not be retried automatically.', sourceType: 'payout', sourceId: r.id });
    }
    return rows.length;
  }

  /** Asks the provider (same idempotency key) what happened to an unknown / reconciliation_required / accepted payout. Never re-sends. */
  async reconcileOne(id: string, actor: string | null): Promise<{ result: 'completed' | 'failed' | 'pending' | 'not_found' | 'skipped' }> {
    const provider = this.providers.current();
    if (!provider.isAvailable()) throw blocked('PAYOUT_PROVIDER_UNCONFIGURED', 'no payout provider is configured');
    const p = (await this.ds.query(`SELECT id, status, idempotency_key, attempt_count FROM payouts WHERE id = $1`, [id]))[0];
    if (!p) throw notFound('payout');
    if (!['processing_unknown', 'reconciliation_required', 'processing'].includes(p.status)) return { result: 'skipped' };
    const ac = new AbortController();
    const s = await callWithTimeout(this.cfg.payoutProviderTimeoutMs, (sig) => provider.status(p.idempotency_key, sig), () => ({ found: false as const, error: true }));
    return this.ds.transaction(async (m) => {
      const cur = (await m.query(`SELECT status FROM payouts WHERE id = $1 FOR UPDATE`, [id]))[0];
      if (!['processing_unknown', 'reconciliation_required', 'processing'].includes(cur.status)) return { result: 'skipped' as const };
      if (!s.found) {
        if ((s as { error?: boolean }).error) return { result: 'pending' as const }; // could not ask: nothing changes
        if (cur.status === 'processing_unknown') { await m.query(`UPDATE payouts SET status = 'reconciliation_required' WHERE id = $1`, [id]); await this.history(m, id, cur.status, 'reconciliation_required', actor, 'provider has no record'); }
        return { result: 'not_found' as const };
      }
      if (s.outcome === 'succeeded') { await this.complete(m, id, cur.status, provider.name, s.providerReference, s.utr ?? null, actor); return { result: 'completed' as const }; }
      if (s.outcome === 'failed') { await this.fail(m, id, cur.status, provider.name, s.code ?? 'PROVIDER_FAILED', actor); return { result: 'failed' as const }; }
      await m.query(`UPDATE payouts SET provider_reference = $2 WHERE id = $1`, [id, s.providerReference]);
      return { result: 'pending' as const };
    }).finally(() => ac.abort());
  }

  /** An authorised person settles an outcome the provider could not confirm (after checking the provider's own records). */
  async resolveManually(actor: string, id: string, d: { outcome: 'completed' | 'failed'; providerReference?: string | null; note: string }, requestId: string | null) {
    if (d.outcome === 'completed' && !d.providerReference) throw blocked('PROVIDER_REFERENCE_REQUIRED', 'confirming a payout as completed needs the provider reference');
    return this.ds.transaction(async (m) => {
      const p = (await m.query(`SELECT id, status, requested_by FROM payouts WHERE id = $1 FOR UPDATE`, [id]))[0];
      if (!p) throw notFound('payout');
      if (!['processing_unknown', 'reconciliation_required'].includes(p.status)) throw conflict('PAYOUT_STATE', `the payout is ${p.status}`);
      if (p.requested_by === actor) throw forbidden('MAKER_CHECKER', 'the person who requested a payout cannot resolve its outcome');
      if (d.outcome === 'completed') await this.complete(m, id, p.status, this.providers.current().name, d.providerReference!, null, actor);
      else await this.fail(m, id, p.status, this.providers.current().name, 'RESOLVED_FAILED_BY_STAFF', actor);
      await auditFinance(m, { actorUserId: actor, action: 'payout.outcome_resolved', entityType: 'payout', entityId: id, before: { status: p.status }, after: { status: d.outcome }, reason: d.note, requestId });
      return { id, status: d.outcome };
    });
  }

  // ---------------------------------------------------------------- provider events (internal; there is NO public webhook endpoint)
  /** Idempotent and order-safe: a replay is recorded as a duplicate, a terminal payout never regresses, an unknown payout is ignored. */
  async handleProviderEvent(e: { provider: string; eventId: string; idempotencyKey: string; status: 'succeeded' | 'failed' | 'processing'; providerReference?: string; utr?: string; payload: unknown }): Promise<{ outcome: 'applied' | 'duplicate' | 'ignored_terminal' | 'ignored_unknown' | 'ignored_state' }> {
    const sha = createHash('sha256').update(JSON.stringify(e.payload ?? {})).digest('hex');
    return this.ds.transaction(async (m) => {
      const p = (await m.query(`SELECT id, status FROM payouts WHERE idempotency_key = $1 FOR UPDATE`, [e.idempotencyKey]))[0];
      const ins = returnedRows<{ id: string }>(await m.query(`INSERT INTO payout_provider_events (provider, provider_event_id, payout_id, event_type, payload_sha256, outcome) VALUES ($1,$2,$3,$4,$5,'received') ON CONFLICT (provider, provider_event_id) DO NOTHING RETURNING id`, [e.provider, e.eventId, p?.id ?? null, e.status, sha]));
      if (!ins.length) return { outcome: 'duplicate' as const };
      if (!p) return { outcome: 'ignored_unknown' as const };
      if (['completed', 'failed', 'cancelled', 'rejected'].includes(p.status)) return { outcome: 'ignored_terminal' as const };
      if (!['processing', 'processing_unknown', 'reconciliation_required'].includes(p.status)) return { outcome: 'ignored_state' as const };
      if (e.status === 'succeeded') await this.complete(m, p.id, p.status, e.provider, e.providerReference ?? 'unknown', e.utr ?? null, null);
      else if (e.status === 'failed') await this.fail(m, p.id, p.status, e.provider, 'PROVIDER_REPORTED_FAILURE', null);
      else if (e.providerReference) await m.query(`UPDATE payouts SET provider_reference = $2 WHERE id = $1`, [p.id, e.providerReference]);
      return { outcome: 'applied' as const };
    });
  }

  // ---------------------------------------------------------------- terminal transitions (always inside the caller's transaction)
  private async complete(m: EntityManager, id: string, from: string, provider: string, providerRef: string, utr: string | null, actor: string | null) {
    const p = (await m.query(`SELECT p.id, p.amount_minor, p.currency, p.settlement_id, a.driver_id, a.fleet_partner_id FROM payouts p JOIN payout_accounts a ON a.id = p.payout_account_id WHERE p.id = $1`, [id]))[0];
    let journalId: string | null = null;
    if (this.cfg.ledgerPostingEnabled) {
      const owner = p.driver_id ? { type: 'driver' as const, id: p.driver_id } : { type: 'fleet_partner' as const, id: p.fleet_partner_id };
      journalId = (await this.ledger.post(m, {
        classification: 'payout_completion', sourceType: 'payout', sourceId: id, currency: p.currency, effectiveAt: new Date(), idempotencyKey: `payout-completion:${id}`, actorUserId: actor,
        lines: [{ account: owner, direction: 'debit', amountMinor: BigInt(p.amount_minor), entryType: 'payout' }, { account: { type: 'platform' }, direction: 'credit', amountMinor: BigInt(p.amount_minor), entryType: 'payout' }],
      })).journalId;
    }
    await m.query(`UPDATE payouts SET status = 'completed', completed_at = now(), provider = $2, provider_reference = $3, locked_until = NULL, journal_id = $4 WHERE id = $1`, [id, provider, providerRef, journalId]);
    await m.query(`INSERT INTO payout_transactions (payout_id, amount_minor, currency, status, provider, provider_transaction_id, utr, occurred_at) VALUES ($1,$2,$3,'succeeded',$4,$5,$6,now())`, [id, p.amount_minor, p.currency, provider, providerRef, utr]);
    // consume the reservation exactly once: the earnings become settled, the settlement paid
    await m.query(`UPDATE driver_earnings SET status = 'settled' WHERE status = 'available' AND id IN (SELECT driver_earning_id FROM payout_items WHERE payout_id = $1 AND status = 'included')`, [id]);
    await m.query(`UPDATE fleet_partner_earnings SET status = 'settled' WHERE status = 'available' AND id IN (SELECT fleet_partner_earning_id FROM payout_items WHERE payout_id = $1 AND status = 'included')`, [id]);
    if (p.settlement_id) await m.query(`UPDATE settlements SET status = 'paid' WHERE id = $1 AND status = 'approved'`, [p.settlement_id]);
    await this.history(m, id, from, 'completed', actor, null);
    await this.events.publish(m, FINANCE_EVENTS.payoutCompleted, 'payout', id, { status: 'completed' });
  }
  private async fail(m: EntityManager, id: string, from: string, provider: string, code: string, actor: string | null) {
    const p = (await m.query(`SELECT amount_minor, currency FROM payouts WHERE id = $1`, [id]))[0];
    await m.query(`UPDATE payouts SET status = 'failed', failure_reason = $2, locked_until = NULL, provider = $3 WHERE id = $1`, [id, code.slice(0, 200), provider]); // the trigger releases the reservation
    await m.query(`INSERT INTO payout_transactions (payout_id, amount_minor, currency, status, provider, failure_reason, occurred_at) VALUES ($1,$2,$3,'failed',$4,$5,now())`, [id, p.amount_minor, p.currency, provider, code.slice(0, 200)]);
    await this.history(m, id, from, 'failed', actor, code.slice(0, 200));
    await this.events.publish(m, FINANCE_EVENTS.payoutFailed, 'payout', id, { status: 'failed' });
  }

  // ---------------------------------------------------------------- reads
  async list(q: { page: number; limit: number; status?: string }, o?: Owner) {
    const w = ['1=1']; const a: unknown[] = [];
    if (o) { a.push(o.id); w.push(`a.${o.kind === 'driver' ? 'driver_id' : 'fleet_partner_id'} = $${a.length}`); }
    if (q.status) { a.push(q.status); w.push(`p.status = $${a.length}`); }
    const where = w.join(' AND ');
    const total = Number((await this.ds.query(`SELECT count(*)::int n FROM payouts p JOIN payout_accounts a ON a.id = p.payout_account_id WHERE ${where}`, a))[0].n);
    const items = await this.ds.query(`SELECT ${COLS} FROM payouts p JOIN payout_accounts a ON a.id = p.payout_account_id WHERE ${where} ORDER BY p.created_at DESC, p.id LIMIT ${q.limit} OFFSET ${(q.page - 1) * q.limit}`, a);
    return { total, items };
  }
  async detail(id: string, o?: Owner) {
    const a: unknown[] = [id]; let w = 'p.id = $1'; if (o) { a.push(o.id); w += ` AND a.${o.kind === 'driver' ? 'driver_id' : 'fleet_partner_id'} = $2`; }
    const p = (await this.ds.query(`SELECT ${COLS} FROM payouts p JOIN payout_accounts a ON a.id = p.payout_account_id WHERE ${w}`, a))[0];
    if (!p) throw notFound('payout');
    const history = await this.ds.query(`SELECT from_status AS "from", to_status AS "to", reason, occurred_at AS "at" FROM payout_status_history WHERE payout_id = $1 ORDER BY occurred_at, id`, [id]);
    return { ...p, history: o ? history.map((h: any) => ({ ...h, reason: undefined })) : history };
  }
}
