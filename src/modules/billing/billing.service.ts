import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { auditFinance, blocked, conflict, notFound } from '../finance/finance-support';
import { FinanceConfig } from '../finance/finance.config';
import { allocate, divRound, minorStr, RoundingMode } from '../finance/money';

export interface TaxComponentDef { type: string; shareBps: number; rateBps: number }

/** Validates a tax-policy component list. No rate is ever supplied by the code: the approver enters them. */
/** Labels the invoice_tax_components schema accepts. They carry no rate and no applicability rule. */
export const TAX_TYPES = ['cgst', 'sgst', 'igst', 'cess', 'tcs', 'other'];
export function validateComponents(mode: string, components: unknown): TaxComponentDef[] {
  if (mode === 'no_tax_approved') { if (Array.isArray(components) && components.length) throw blocked('TAX_COMPONENTS_NOT_ALLOWED', 'a no-tax policy has no components'); return []; }
  if (!Array.isArray(components) || !components.length || components.length > 6) throw blocked('TAX_COMPONENTS_INVALID', 'a split policy needs 1-6 components');
  const out = components.map((c: any) => {
    const type = typeof c?.type === 'string' ? c.type.trim().toLowerCase() : '';
    if (!TAX_TYPES.includes(type) || !Number.isInteger(c.shareBps) || c.shareBps < 0 || c.shareBps > 10_000 || !Number.isInteger(c.rateBps) || c.rateBps < 0 || c.rateBps > 10_000) {
      throw blocked('TAX_COMPONENTS_INVALID', 'each component needs a type (one of cgst, sgst, igst, cess, tcs, other: the labels the invoice schema accepts; applicability and rates are chosen by the approver), shareBps and rateBps (integers within 0..10000)');
    }
    return { type, shareBps: c.shareBps as number, rateBps: c.rateBps as number };
  });
  if (out.reduce((a, c) => a + c.shareBps, 0) !== 10_000) throw blocked('TAX_SHARES_INVALID', 'component shares must add up to exactly 10000 basis points');
  if (new Set(out.map((c) => c.type)).size !== out.length) throw blocked('TAX_COMPONENTS_INVALID', 'component types must be unique');
  return out;
}

/** Splits the booking's FROZEN tax amount over the policy components so the parts add up exactly. The policy never produces tax by itself. */
export function splitTax(taxMinor: bigint, taxableMinor: bigint, comps: TaxComponentDef[]): { type: string; rateBps: number; taxableMinor: bigint; taxMinor: bigint }[] {
  const taxes = allocate(taxMinor, comps.map((c) => c.shareBps));
  const bases = allocate(taxableMinor, comps.map((c) => c.shareBps));
  return comps.map((c, i) => ({ type: c.type, rateBps: c.rateBps, taxableMinor: bases[i], taxMinor: taxes[i] }));
}

@Injectable()
export class BillingService {
  constructor(private readonly ds: DataSource, private readonly cfg: FinanceConfig) {}

  // ------------------------------------------------------------- supplier (platform) billing profile
  async listSupplierProfiles() {
    return this.ds.query(`SELECT id, legal_name AS "legalName", gstin, state_code AS "stateCode", city, country_code AS "countryCode", is_default AS "isDefault", created_at AS "createdAt" FROM billing_profiles WHERE profile_type = 'platform' AND deleted_at IS NULL ORDER BY created_at`);
  }
  async createSupplierProfile(actor: string, d: { legalName: string; gstin?: string | null; pan?: string | null; email?: string | null; addressLine1: string; addressLine2?: string | null; city: string; stateCode?: string | null; postalCode?: string | null }, requestId: string | null) {
    return this.ds.transaction(async (m) => {
      const r = (await m.query(
        `INSERT INTO billing_profiles (profile_type, legal_name, gstin, pan, email, address_line1, address_line2, city, state_code, postal_code, is_default) VALUES ('platform',$1,$2,$3,$4,$5,$6,$7,$8,$9,false) RETURNING id`,
        [d.legalName, d.gstin ?? null, d.pan ?? null, d.email ?? null, d.addressLine1, d.addressLine2 ?? null, d.city, d.stateCode ?? null, d.postalCode ?? null]))[0];
      await auditFinance(m, { actorUserId: actor, action: 'billing.supplier_profile_created', entityType: 'billing_profile', entityId: r.id, requestId });
      return { id: r.id };
    });
  }

  // ------------------------------------------------------------- tax policies
  async listTaxPolicies() {
    return this.ds.query(`SELECT id, version_number AS "versionNumber", status, tax_mode AS "taxMode", components, rounding_mode AS "roundingMode", effective_from AS "effectiveFrom", effective_until AS "effectiveUntil", supplier_billing_profile_id AS "supplierBillingProfileId", published_at AS "publishedAt" FROM tax_policy_versions ORDER BY version_number DESC LIMIT 100`);
  }
  async createTaxPolicy(actor: string, d: { supplierBillingProfileId: string; taxMode: 'split_booking_tax' | 'no_tax_approved'; components?: unknown; roundingMode: RoundingMode; effectiveFrom: string; effectiveUntil?: string | null }, requestId: string | null) {
    const comps = validateComponents(d.taxMode, d.components ?? []);
    return this.ds.transaction(async (m) => {
      if (!(await m.query(`SELECT 1 FROM billing_profiles WHERE id = $1 AND profile_type = 'platform' AND deleted_at IS NULL`, [d.supplierBillingProfileId])).length) throw notFound('supplier billing profile');
      await m.query(`SELECT pg_advisory_xact_lock(hashtext('tax_policy_versions'))`);
      const r = (await m.query(
        `INSERT INTO tax_policy_versions (version_number, supplier_billing_profile_id, tax_mode, components, rounding_mode, effective_from, effective_until, created_by)
         VALUES ((SELECT COALESCE(max(version_number), 0) + 1 FROM tax_policy_versions), $1,$2,$3::jsonb,$4,$5,$6,$7) RETURNING id, version_number`,
        [d.supplierBillingProfileId, d.taxMode, JSON.stringify(comps), d.roundingMode, d.effectiveFrom, d.effectiveUntil ?? null, actor]))[0];
      await auditFinance(m, { actorUserId: actor, action: 'billing.tax_policy_created', entityType: 'tax_policy_version', entityId: r.id, after: { status: 'draft', taxMode: d.taxMode }, requestId });
      return { id: r.id, versionNumber: r.version_number };
    });
  }
  /** Publishing makes a version immutable (database trigger) and the one effective for its period (database exclusion constraint forbids overlaps). */
  async publishTaxPolicy(actor: string, id: string, requestId: string | null) {
    return this.ds.transaction(async (m) => {
      const row = (await m.query(`SELECT status FROM tax_policy_versions WHERE id = $1 FOR UPDATE`, [id]))[0];
      if (!row) throw notFound('tax policy');
      if (row.status !== 'draft') throw conflict('TAX_POLICY_NOT_DRAFT', `the policy is ${row.status}`);
      try {
        await m.query(`UPDATE tax_policy_versions SET status = 'published', published_at = now(), published_by = $2 WHERE id = $1`, [id, actor]);
      } catch (e: any) {
        if (/ex_tax_policy_versions_no_overlap/.test(String(e?.message))) throw conflict('TAX_POLICY_OVERLAP', 'another published policy covers part of this period');
        throw e;
      }
      await auditFinance(m, { actorUserId: actor, action: 'billing.tax_policy_published', entityType: 'tax_policy_version', entityId: id, before: { status: 'draft' }, after: { status: 'published' }, requestId });
      return { id, status: 'published' };
    });
  }
  /** The published policy effective at `at`, or a blocking-exception-worthy null. */
  async effectiveTaxPolicy(at: Date, q: { query: DataSource['query'] } = this.ds) {
    const r = await q.query(`SELECT id, supplier_billing_profile_id, tax_mode, components, rounding_mode FROM tax_policy_versions WHERE status = 'published' AND validity @> $1::timestamptz`, [at]);
    return r[0] ?? null;
  }

  // ------------------------------------------------------------- booking financial summary
  /** Amount fields are minor units (BigInt here, JSON integers on the wire via the finance money boundary). Everything comes from authoritative records; nothing is repriced. */
  async summaryFor(bookingId: string, scope: { customerId?: string }) {
    const b = (await this.ds.query(
      `SELECT b.id, b.booking_number, b.customer_id, b.booking_status, b.payment_status, b.currency, b.subtotal_minor, b.discount_minor, b.tax_minor, b.total_minor, b.amount_due_now_minor, b.quote_id,
              (SELECT total_minor FROM quotes WHERE id = b.quote_id) AS quoted_total
         FROM bookings b WHERE b.id = $1 ${scope.customerId ? 'AND b.customer_id = $2' : ''}`, scope.customerId ? [bookingId, scope.customerId] : [bookingId]))[0];
    if (!b) throw notFound('booking');
    const lines = await this.ds.query(
      `SELECT line_kind AS kind, description, charge_status AS "chargeStatus", amount_minor::text AS "amountMinor" FROM quote_fare_components WHERE quote_id = $1 AND counts_toward_total ORDER BY line_order`, [b.quote_id]);
    const trip = (await this.ds.query(
      `SELECT c.final_fare_minor, c.extra_charges_minor, c.bill_version FROM trip_completion_records c JOIN trips t ON t.id = c.trip_id WHERE t.booking_id = $1 ORDER BY c.bill_version DESC LIMIT 1`, [bookingId]))[0] ?? null;
    const collected = BigInt((await this.ds.query(
      `SELECT COALESCE(sum(t.amount_minor), 0)::text AS s FROM payment_transactions t JOIN payment_orders o ON o.id = t.payment_order_id WHERE o.booking_id = $1 AND t.direction = 'inbound' AND t.transaction_type = 'capture' AND t.status = 'succeeded'`, [bookingId]))[0].s);
    const ref = (await this.ds.query(
      `SELECT COALESCE(sum(r.amount_minor) FILTER (WHERE r.status IN ('requested','approved','processing')), 0)::text AS pending,
              COALESCE((SELECT sum(x.amount_minor) FROM refund_transactions x JOIN refunds r2 ON r2.id = x.refund_id WHERE r2.booking_id = $1 AND x.status = 'succeeded'), 0)::text AS done
         FROM refunds r WHERE r.booking_id = $1`, [bookingId]))[0];
    const refunded = BigInt(ref.done); const pending = BigInt(ref.pending);
    const finalBill = trip ? BigInt(trip.final_fare_minor) + BigInt(trip.extra_charges_minor) : null;
    const confirmed = BigInt(b.total_minor);
    const basis = finalBill ?? confirmed;
    const net = collected - refunded;
    const inv = await this.ds.query(`SELECT id, invoice_number AS "invoiceNumber", status, total_minor::text AS "totalMinor", issued_at AS "issuedAt" FROM invoices WHERE booking_id = $1 AND status <> 'cancelled' ORDER BY created_at`, [bookingId]);
    return {
      bookingId: b.id, bookingNumber: b.booking_number, currency: b.currency, bookingStatus: b.booking_status, paymentStatus: b.payment_status,
      quotedAmountMinor: minorStr(BigInt(b.quoted_total ?? b.total_minor)), confirmedAmountMinor: minorStr(confirmed), finalBillAmountMinor: finalBill === null ? null : minorStr(finalBill), billVersion: trip?.bill_version ?? null,
      subtotalMinor: minorStr(BigInt(b.subtotal_minor)), discountMinor: minorStr(BigInt(b.discount_minor)), taxMinor: minorStr(BigInt(b.tax_minor)),
      collectedMinor: minorStr(collected), refundedMinor: minorStr(refunded), pendingRefundMinor: minorStr(pending), netCollectedMinor: minorStr(net),
      outstandingMinor: minorStr(basis > net ? basis - net : 0n), lines, invoices: inv,
      notes: ['Amounts are integer minor units (JSON integers).', 'Nothing here is re-priced: it is read from the booking snapshot, the completed trip bill and the payment and refund records.'],
    };
  }
  roundingFor(policyMode: RoundingMode | null): RoundingMode { const m = policyMode ?? this.cfg.roundingMode; if (!m) throw blocked('ROUNDING_POLICY_UNCONFIGURED', 'the rounding policy is not configured (D-FIN-11)'); return m; }
  rounding(x: bigint, n: bigint, d: bigint, mode: RoundingMode) { return divRound(x * n, d, mode); }
}
