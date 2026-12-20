import { createHash } from 'node:crypto';
import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { paginate } from '../../../common/utils/pagination.util';
import { FleetAuditService } from '../../fleet/fleet-audit.service';
import { iso, like, minor, minorOrNull, notFound, unprocessable } from '../common';
import { advanceDue, paymentTerms } from '../payment-terms';
import { binder, pageLimit, pageOf } from '../query';
import type { CreateQuoteDto, EstimateDto, JourneyDto } from '../pricing/journey.dto';
import { PricingService, type JourneyContext, type PricedCategory } from '../pricing/pricing.service';
import type { AdminQuoteQuery, PackageCatalogueQuery, PlaceSearchQuery, QuoteListQuery } from './customer.dto';

/** Hard cap of the customer service-area listing. */
const SERVICE_AREA_LIST_MAX = 500;
const stable = (v: unknown): string => {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${stable((v as any)[k])}`).join(',')}}`;
};
const cardOf = (c: PricedCategory['category']) => ({
  id: c.id, code: c.code, name: c.name, vehicleClass: c.vehicleClass, minPassengerCapacity: c.minPassengerCapacity, passengerCapacity: c.passengerCapacity,
  largeLuggageCapacity: c.largeLuggageCapacity, smallLuggageCapacity: c.smallLuggageCapacity, acAvailable: c.acAvailable, description: c.description,
});
const QUOTE_COLS = `q.id, q.user_id, q.status, q.created_at, q.expires_at, q.pickup_at, q.estimated_end_at, q.passenger_count, q.large_luggage_count, q.small_luggage_count, q.estimated_distance_km,
  q.estimated_duration_minutes, q.package_id, q.currency, q.subtotal_minor, q.discount_minor, q.tax_minor, q.total_minor, q.amount_due_now_minor, q.price_hash, q.service_type_id, q.service_area_id,
  q.vehicle_category_id, q.promotion_id, st.code AS st_code, st.name AS st_name, sa.code AS sa_code, sa.name AS sa_name, pr.code AS promo_code`;
const QUOTE_FROM = `quotes q JOIN service_types st ON st.id = q.service_type_id JOIN service_areas sa ON sa.id = q.service_area_id LEFT JOIN promotions pr ON pr.id = q.promotion_id`;

/**
 * Customer-facing discovery, search, fare estimation and quotations (Phase 12). Nothing here reserves a vehicle, holds inventory, redeems a
 * promotion, creates a booking or takes a payment. A price comes only from the server (PricingService); a client can send a journey, never an amount or a distance.
 */
@Injectable()
export class CustomerCommercialService {
  constructor(private readonly ds: DataSource, private readonly pricing: PricingService, private readonly audit: FleetAuditService, private readonly config: ConfigService) {}

  /* ============================================================ discovery */
  async serviceTypes() {
    return (await this.ds.query(`SELECT id, code, name, trip_type, requires_return, description FROM service_types WHERE status = 'active' ORDER BY display_order, name, id`))
      .map((r: any) => ({ id: r.id, code: r.code, name: r.name, tripType: r.trip_type, requiresReturn: r.requires_return, description: r.description ?? null }));
  }
  /**
   * Customer-facing service areas: the same areas journey resolution can pick (active, not deleted, inside their effective dates), nothing else.
   * Fixed field list, never the entity: no boundary, buffers, status, effective dates, audit fields or Book Now flag. Bounded: a runaway catalogue
   * cannot make this an unbounded read (the cap is far above any real number of service areas).
   */
  async serviceAreas() {
    const rows: any[] = await this.ds.query(
      `SELECT a.id, a.code, a.name, a.timezone, a.min_lead_time_minutes, c.id AS city_id, c.name AS city_name, s.name AS state_name
         FROM service_areas a JOIN cities c ON c.id = a.city_id JOIN states s ON s.id = c.state_id
        WHERE a.status = 'active' AND a.deleted_at IS NULL AND a.effective_from <= now() AND (a.effective_until IS NULL OR a.effective_until > now())
        ORDER BY a.name, a.code, a.id LIMIT ${SERVICE_AREA_LIST_MAX}`);
    return rows.map((r) => ({ id: r.id, code: r.code, name: r.name, city: { id: r.city_id, name: r.city_name }, stateName: r.state_name, timezone: r.timezone, minLeadTimeMinutes: Number(r.min_lead_time_minutes) }));
  }
  async places(q: PlaceSearchQuery) {
    const max = Math.min(100, Number(this.config.get('CATALOGUE_PLACE_SEARCH_MAX', 25)) || 25);
    const limit = Math.max(1, Math.min(q.limit ?? max, max));
    const vals: unknown[] = []; const b = binder(vals); const where = ['t.is_active', 't.deleted_at IS NULL'];
    if (q.q && q.q.trim().length >= 2) where.push(`(t.name ILIKE ${b(`%${like(q.q.trim())}%`)} OR t.code ILIKE $${vals.length})`);
    if (q.placeType) where.push(`t.place_type = ${b(q.placeType)}`);
    if (q.cityId) where.push(`t.city_id = ${b(q.cityId)}`);
    if (q.serviceAreaId) {
      // The area must be one journey resolution could pick right now; otherwise 404 (an unknown and an inactive area are not distinguished).
      const area = await this.ds.query(
        `SELECT id FROM service_areas WHERE id = $1 AND status = 'active' AND deleted_at IS NULL AND effective_from <= now() AND (effective_until IS NULL OR effective_until > now())`, [q.serviceAreaId]);
      if (!area.length) throw notFound('service area', 'SERVICE_AREA_NOT_FOUND');
      // Same predicate as PricingService journey resolution: ST_Covers(boundary, place location) (a place exactly on the boundary is covered).
      where.push(`EXISTS (SELECT 1 FROM service_areas sa WHERE sa.id = ${b(q.serviceAreaId)} AND ST_Covers(sa.boundary, t.location))`);
    }
    vals.push(limit);
    // Public places only: this table holds no customer address, and nothing about who uses a place.
    return (await this.ds.query(`SELECT t.id, t.place_type, t.name, t.address, ST_Y(t.location) AS lat, ST_X(t.location) AS lng FROM places t WHERE ${where.join(' AND ')} ORDER BY t.name, t.id LIMIT $${vals.length}`, vals))
      .map((r: any) => ({ id: r.id, placeType: r.place_type, name: r.name, address: r.address ?? null, latitude: Number(r.lat), longitude: Number(r.lng) }));
  }
  async packages(q: PackageCatalogueQuery) {
    const vals: unknown[] = []; const b = binder(vals);
    const where = [`t.status = 'active'`, 't.deleted_at IS NULL', 't.effective_from <= now()', '(t.effective_until IS NULL OR t.effective_until > now())'];
    if (q.serviceTypeId) where.push(`t.service_type_id = ${b(q.serviceTypeId)}`);
    if (q.serviceAreaId) where.push(`(t.service_area_id IS NULL OR t.service_area_id = ${b(q.serviceAreaId)})`);
    return (await this.ds.query(`SELECT t.id, t.code, t.name, t.service_type_id, t.vehicle_category_id, t.included_hours, t.included_km, t.included_days, t.description FROM travel_packages t WHERE ${where.join(' AND ')} ORDER BY t.display_order, t.name, t.id`, vals))
      .map((r: any) => ({ id: r.id, code: r.code, name: r.name, serviceTypeId: r.service_type_id, vehicleCategoryId: r.vehicle_category_id ?? null, includedHours: r.included_hours ?? null, includedKm: r.included_km ?? null, includedDays: r.included_days ?? null, description: r.description ?? null }));
  }
  /** Categories the business has published AND commercially cleared. A draft, inactive or compliance_pending category (Bike, Scooty) is not listed. */
  async vehicleCategories() {
    const rows: any[] = await this.ds.query(
      `SELECT c.id, c.code, c.name, c.vehicle_class, c.min_passenger_capacity, c.passenger_capacity, c.large_luggage_capacity, c.small_luggage_capacity, c.ac_available, c.description
         FROM vehicle_categories c WHERE c.deleted_at IS NULL AND c.status = 'active' AND c.operating_eligibility = 'eligible' ORDER BY c.rank_order, c.display_order, c.name, c.id`);
    const feats: any[] = rows.length ? await this.ds.query(`SELECT vehicle_category_id, feature_code, label FROM vehicle_category_features WHERE vehicle_category_id = ANY($1::uuid[]) ORDER BY feature_code`, [rows.map((r) => r.id)]) : [];
    return rows.map((r) => ({
      id: r.id, code: r.code, name: r.name, vehicleClass: r.vehicle_class, minPassengerCapacity: r.min_passenger_capacity ?? null, passengerCapacity: r.passenger_capacity,
      largeLuggageCapacity: r.large_luggage_capacity, smallLuggageCapacity: r.small_luggage_capacity, acAvailable: r.ac_available, description: r.description ?? null,
      features: feats.filter((f) => f.vehicle_category_id === r.id).map((f) => ({ code: f.feature_code, label: f.label })),
    }));
  }

  /* ============================================================ search and estimate */
  /** One consistent snapshot of the configuration for the whole search. Read-only; nothing is locked or held. */
  async search(j: JourneyDto) {
    return this.ds.transaction('REPEATABLE READ', async (m) => {
      await m.query('SET TRANSACTION READ ONLY');
      const c = await this.pricing.prepare(m, j, false);
      const cands = await this.pricing.candidates(m, c);
      const items: Array<{ category: ReturnType<typeof cardOf>; fare: ReturnType<PricingService['fareDto']> }> = [];
      let reason: string | null = cands.length ? null : 'NO_CATEGORY_FOR_LOAD';
      for (const cat of cands) {
        try {
          const p = await this.pricing.price(m, c, cat, { lock: false });
          items.push({ category: cardOf(cat), fare: this.pricing.fareDto(p.fare) });
        } catch (e) {
          if (!(e instanceof UnprocessableEntityException)) throw e;
          reason = reason ?? String((e.getResponse() as any).code ?? 'UNAVAILABLE'); // a category without a price is simply not offered
        }
      }
      return {
        serviceTypeId: c.serviceType.id, serviceAreaId: c.area.id, pickupAt: c.pickupAt.toISOString(), estimatedEndAt: c.endAt.toISOString(),
        distanceKm: c.legs.length ? Number(c.distanceKmHundredths) / 100 : null, durationMinutes: c.durationMinutes, items, availabilityGuaranteed: false as const, reason: items.length ? null : reason ?? 'UNAVAILABLE',
      };
    });
  }
  async estimate(userId: string, e: EstimateDto) {
    return this.ds.transaction('REPEATABLE READ', async (m) => {
      await m.query('SET TRANSACTION READ ONLY');
      const c = await this.pricing.prepare(m, e, false);
      const cat = await this.pricing.category(m, c, e.vehicleCategoryId, false);
      const p = await this.pricing.price(m, c, cat, { lock: false, promotionCode: e.promotionCode, userId });
      return { ...this.summary(c, p), fare: this.pricing.fareDto(p.fare), promotionCode: p.promotion?.code ?? null, availabilityGuaranteed: false as const };
    });
  }
  private summary(c: JourneyContext, p: PricedCategory) {
    return {
      serviceTypeId: c.serviceType.id, serviceAreaId: c.area.id, category: cardOf(p.category), pickupAt: c.pickupAt.toISOString(), estimatedEndAt: c.endAt.toISOString(),
      distanceKm: c.legs.length ? Number(c.distanceKmHundredths) / 100 : null, durationMinutes: c.durationMinutes,
    };
  }

  /* ============================================================ quotations */
  private validityMinutes(): number {
    const v = Number(this.config.get('QUOTE_VALIDITY_MINUTES'));
    if (!Number.isInteger(v) || v < 5) throw unprocessable('QUOTE_VALIDITY_NOT_CONFIGURED', 'quotations are not enabled: the validity period has not been configured');
    return v;
  }
  private async policies(m: EntityManager) {
    const one = async (type: string, required: boolean): Promise<string | null> => {
      const rows: any[] = await m.query(
        `SELECT pv.id FROM policy_versions pv JOIN policy_definitions pd ON pd.id = pv.policy_definition_id
          WHERE pd.policy_type = $1 AND pv.status = 'published' AND pv.validity @> now() ORDER BY pv.id LIMIT 2 FOR SHARE OF pv`, [type]);
      if (rows.length > 1) throw unprocessable(`${type.toUpperCase()}_POLICY_AMBIGUOUS`, `more than one ${type} policy is in force: the configuration must be corrected`);
      if (!rows.length) { if (required) throw unprocessable('CANCELLATION_POLICY_NOT_CONFIGURED', 'quotations are not enabled: no cancellation policy is published'); return null; }
      return rows[0].id;
    };
    return { cancellation: (await one('cancellation', true))!, rescheduling: await one('rescheduling', false) };
  }

  async createQuote(p: AuthPrincipal, dto: CreateQuoteDto, ctx: ClientContext) {
    const validity = this.validityMinutes(); // fails closed before any work
    const terms = paymentTerms(this.config); // so does the advance-payment policy
    try {
      return await this.ds.transaction(async (m) => {
        const c = await this.pricing.prepare(m, dto, true);
        const cat = await this.pricing.category(m, c, dto.vehicleCategoryId, true);
        const priced = await this.pricing.price(m, c, cat, { lock: true, promotionCode: dto.promotionCode, userId: p.userId });
        const pol = await this.policies(m);
        const f = priced.fare;
        const snapshot = { ...this.snapshot(c, priced, pol), payment: { mode: terms.mode, bps: terms.bps, fixedMinor: terms.fixedMinor, amountDueNowMinor: Number(advanceDue(terms, f.totalMinor)) } };
        const hash = createHash('sha256').update(stable(snapshot)).digest('hex');
        const q = (await m.query(
          `INSERT INTO quotes (user_id, service_type_id, service_area_id, vehicle_category_id, package_id, route_id, pickup_at, estimated_end_at, passenger_count, large_luggage_count, small_luggage_count,
              estimated_distance_km, estimated_duration_minutes, tariff_version_id, cancellation_policy_version_id, rescheduling_policy_version_id, promotion_id, currency,
              subtotal_minor, discount_minor, tax_minor, total_minor, amount_due_now_minor, status, expires_at, price_hash, pricing_snapshot)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'INR',$18,$19,$20,$21,$25,'active', LEAST(now() + ($22::int * interval '1 minute'), $7::timestamptz),$23,$24::jsonb) RETURNING id`,
          [p.userId, c.serviceType.id, c.area.id, cat.id, c.pkg?.id ?? null, c.outboundRouteId, c.pickupAt, c.endAt, c.passengerCount, c.largeLuggage, c.smallLuggage,
            c.legs.length ? (Number(c.distanceKmHundredths) / 100).toFixed(2) : null, c.durationMinutes, priced.tariff.versionId, pol.cancellation, pol.rescheduling, priced.promotion?.id ?? null,
            f.subtotalMinor.toString(), f.discountMinor.toString(), f.taxMinor.toString(), f.totalMinor.toString(), validity, hash, JSON.stringify(snapshot), advanceDue(terms, f.totalMinor).toString()]))[0];
        const comp: Record<string, string> = Object.fromEntries((await m.query(`SELECT code, id FROM pricing_components`)).map((r: any) => [r.code, r.id]));
        let order = 0;
        for (const l of f.lines) {
          if (!comp[l.componentCode]) throw unprocessable('PRICING_COMPONENT_MISSING', 'a pricing component is not seeded');
          await m.query(
            `INSERT INTO quote_fare_components (quote_id, pricing_component_id, line_kind, charge_status, counts_toward_total, description, quantity, unit_amount_minor, amount_minor, tax_rate_id, tax_rate_bps, line_order)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
            [q.id, comp[l.componentCode], l.lineKind, l.chargeStatus, l.countsTowardTotal, l.description, l.quantity, l.unitAmountMinor.toString(), l.amountMinor.toString(), l.taxRateId ?? null, l.taxRateBps ?? null, order++]);
        }
        await this.items(m, q.id, c, f.subtotalMinor);
        await this.audit.record(m, { action: 'commercial.quote.created', actorUserId: p.userId, entityType: 'quote', entityId: q.id, after: { totalMinor: minor(f.totalMinor), status: 'active' }, ctx });
        await this.audit.publish(m, 'commercial.quote.created', 'quote', q.id, { serviceTypeId: c.serviceType.id, vehicleCategoryId: cat.id, totalMinor: minor(f.totalMinor), expiresInMinutes: validity });
        return this.view(m, q.id, p.userId);
      });
    } catch (e: any) {
      if (e?.code === '23000' && /cannot be quoted/.test(String(e?.message))) throw new ConflictException({ message: 'QUOTE_NOT_OFFERABLE: the configuration changed while the quotation was prepared, please retry', code: 'QUOTE_NOT_OFFERABLE' });
      throw e;
    }
  }

  private snapshot(c: JourneyContext, p: PricedCategory, pol: { cancellation: string; rescheduling: string | null }) {
    return {
      schema: 1, engineVersion: p.fare.engineVersion, currency: 'INR',
      journey: { pickupAt: c.pickupAt.toISOString(), returnAt: c.returnAt?.toISOString() ?? null, estimatedEndAt: c.endAt.toISOString(), days: c.days, passengerCount: c.passengerCount, largeLuggageCount: c.largeLuggage, smallLuggageCount: c.smallLuggage },
      serviceType: { id: c.serviceType.id, code: c.serviceType.code, billingBasis: c.serviceType.billingBasis }, serviceArea: { id: c.area.id, code: c.area.code },
      category: { id: p.category.id, code: p.category.code, passengerCapacity: p.category.passengerCapacity },
      legs: c.legs.map((l) => ({ kind: l.kind, routeId: l.routeId, distanceKmHundredths: Number(l.distanceKmHundredths), durationMinutes: l.durationMinutes })),
      package: c.pkg ? { id: c.pkg.id, name: c.pkg.name, includedHours: c.pkg.includedHours, includedKm: c.pkg.includedKm, includedDays: c.pkg.includedDays } : null,
      tariff: p.tariff, tax: { mode: p.tax.mode, rates: p.tax.rates.map((r) => ({ id: r.id, code: r.code, rateBps: r.rateBps })) },
      promotion: p.promotion ? { id: p.promotion.id, code: p.promotion.code } : null, policies: pol,
      lines: p.fare.lines.map((l) => ({ componentCode: l.componentCode, lineKind: l.lineKind, chargeStatus: l.chargeStatus, countsTowardTotal: l.countsTowardTotal, quantity: l.quantity, unitAmountMinor: Number(l.unitAmountMinor), amountMinor: Number(l.amountMinor) })),
      totals: { subtotalMinor: minor(p.fare.subtotalMinor), discountMinor: minor(p.fare.discountMinor), taxMinor: minor(p.fare.taxMinor), totalMinor: minor(p.fare.totalMinor) },
    };
  }
  private async items(m: EntityManager, quoteId: string, c: JourneyContext, subtotal: bigint) {
    const stops: Array<[number, string, any, Date | null]> = [[1, 'pickup', c.pickup, c.pickupAt]];
    if (c.drop) {
      stops.push([2, c.serviceType.requiresReturn ? 'return_pickup' : 'drop', c.drop, c.serviceType.requiresReturn ? c.returnAt : c.endAt]);
      if (c.serviceType.requiresReturn) stops.push([3, 'drop', c.pickup, c.endAt]);
    }
    for (const [seq, type, pl, at] of stops)
      await m.query(`INSERT INTO quote_stops (quote_id, stop_sequence, stop_type, place_id, address, location, planned_at) VALUES ($1,$2,$3,$4,$5, ST_SetSRID(ST_MakePoint($6::float8,$7::float8),4326), $8)`,
        [quoteId, seq, type, pl.id, pl.address ?? pl.name, pl.lng, pl.lat, at]);
    if (c.pkg) { await m.query(`INSERT INTO quote_items (quote_id, item_sequence, item_type, description, distance_km, duration_minutes, amount_minor) VALUES ($1,1,'package',$2,NULL,$3,$4)`, [quoteId, c.pkg.name, Math.round((c.endAt.getTime() - c.pickupAt.getTime()) / 60000), subtotal.toString()]); return; }
    const total = c.distanceKmHundredths; let left = subtotal; let seq = 1;
    for (const [i, l] of c.legs.entries()) {
      const share = i === c.legs.length - 1 ? left : total > 0n ? (subtotal * l.distanceKmHundredths) / total : 0n;
      left -= share;
      await m.query(`INSERT INTO quote_items (quote_id, item_sequence, item_type, description, distance_km, duration_minutes, amount_minor) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [quoteId, seq++, l.kind, l.kind === 'leg' ? 'Outbound journey' : 'Return journey', (Number(l.distanceKmHundredths) / 100).toFixed(2), l.durationMinutes, share.toString()]);
    }
  }

  /** Effective status: an `active` quotation past its expiry reads as `expired` (the row itself is not rewritten here). */
  private async view(db: DataSource | EntityManager, id: string, ownerId?: string) {
    const r = (await db.query(`SELECT ${QUOTE_COLS} FROM ${QUOTE_FROM} WHERE q.id = $1${ownerId ? ' AND q.user_id = $2' : ''}`, ownerId ? [id, ownerId] : [id]))[0];
    if (!r) throw new NotFoundException({ message: 'QUOTE_NOT_FOUND: quotation not found', code: 'QUOTE_NOT_FOUND' });
    const [lines, stops, cat] = await Promise.all([
      db.query(`SELECT pc.code, f.line_kind, f.charge_status, f.counts_toward_total, f.description, f.quantity, f.unit_amount_minor, f.amount_minor FROM quote_fare_components f JOIN pricing_components pc ON pc.id = f.pricing_component_id WHERE f.quote_id = $1 ORDER BY f.line_order`, [id]),
      db.query(`SELECT stop_sequence, stop_type, place_id, address, planned_at FROM quote_stops WHERE quote_id = $1 ORDER BY stop_sequence`, [id]),
      db.query(`SELECT id, code, name, vehicle_class, min_passenger_capacity, passenger_capacity, large_luggage_capacity, small_luggage_capacity, ac_available, description FROM vehicle_categories WHERE id = $1`, [r.vehicle_category_id]),
    ]);
    const k = cat[0];
    return {
      id: r.id, status: r.status === 'active' && new Date(r.expires_at) <= new Date() ? 'expired' : r.status, createdAt: iso(r.created_at)!, expiresAt: iso(r.expires_at)!, pickupAt: iso(r.pickup_at)!, estimatedEndAt: iso(r.estimated_end_at)!,
      passengerCount: r.passenger_count, largeLuggageCount: r.large_luggage_count, smallLuggageCount: r.small_luggage_count, estimatedDistanceKm: r.estimated_distance_km == null ? null : Number(r.estimated_distance_km),
      estimatedDurationMinutes: r.estimated_duration_minutes ?? null, serviceType: { id: r.service_type_id, code: r.st_code, name: r.st_name }, serviceArea: { id: r.service_area_id, code: r.sa_code, name: r.sa_name },
      category: { id: k.id, code: k.code, name: k.name, vehicleClass: k.vehicle_class, minPassengerCapacity: k.min_passenger_capacity ?? null, passengerCapacity: k.passenger_capacity, largeLuggageCapacity: k.large_luggage_capacity, smallLuggageCapacity: k.small_luggage_capacity, acAvailable: k.ac_available, description: k.description ?? null },
      packageId: r.package_id ?? null, stops: stops.map((s: any) => ({ sequence: s.stop_sequence, type: s.stop_type, placeId: s.place_id ?? null, address: s.address, plannedAt: iso(s.planned_at) })),
      promotionCode: r.promo_code ?? null, currency: r.currency, subtotalMinor: minor(r.subtotal_minor), discountMinor: minor(r.discount_minor), taxMinor: minor(r.tax_minor), totalMinor: minor(r.total_minor), amountDueNowMinor: minor(r.amount_due_now_minor),
      lines: lines.map((l: any) => ({ componentCode: l.code, lineKind: l.line_kind, chargeStatus: l.charge_status, countsTowardTotal: l.counts_toward_total, description: l.description, quantity: String(l.quantity), unitAmountMinor: minor(l.unit_amount_minor), amountMinor: minor(l.amount_minor) })),
      priceHash: String(r.price_hash).trim(), availabilityGuaranteed: false as const,
    };
  }
  /** Ownership is part of the query: another customer's quotation is indistinguishable from a missing one. */
  getMine(userId: string, id: string) { return this.view(this.ds, id, userId); }
  async listMine(userId: string, q: QuoteListQuery) {
    const limit = pageLimit(q.limit);
    const vals: unknown[] = [userId]; const b = binder(vals); const where = ['q.user_id = $1'];
    if (q.status === 'expired') where.push(`(q.status = 'expired' OR (q.status = 'active' AND q.expires_at <= now()))`);
    else if (q.status === 'active') where.push(`q.status = 'active' AND q.expires_at > now()`);
    else if (q.status) where.push(`q.status = ${b(q.status)}`);
    const total = Number((await this.ds.query(`SELECT count(*) AS n FROM quotes q WHERE ${where.join(' AND ')}`, vals))[0].n);
    const ids: any[] = await this.ds.query(`SELECT q.id FROM quotes q WHERE ${where.join(' AND ')} ORDER BY q.created_at DESC, q.id LIMIT ${b(limit)} OFFSET ${b((q.page - 1) * limit)}`, vals);
    return paginate(await Promise.all(ids.map((x) => this.view(this.ds, x.id, userId))), total, q.page, limit);
  }

  /* ============================================================ staff read */
  async adminList(q: AdminQuoteQuery) {
    const vals: unknown[] = []; const b = binder(vals); const where: string[] = [];
    if (q.status) where.push(`q.status = ${b(q.status)}`);
    if (q.userId) where.push(`q.user_id = ${b(q.userId)}`);
    if (q.createdFrom) where.push(`q.created_at >= ${b(new Date(q.createdFrom))}`);
    if (q.createdTo) where.push(`q.created_at < ${b(new Date(q.createdTo))}`);
    return pageOf(this.ds, { select: `q.id, q.status, q.created_at, q.expires_at, q.pickup_at, q.total_minor, q.currency, q.service_type_id, q.vehicle_category_id`, from: 'quotes q', where, vals, orderBy: 'q.created_at DESC', page: q.page, limit: pageLimit(q.limit) },
      (r) => ({ id: r.id, status: r.status === 'active' && new Date(r.expires_at) <= new Date() ? 'expired' : r.status, createdAt: iso(r.created_at)!, expiresAt: iso(r.expires_at)!, pickupAt: iso(r.pickup_at)!, totalMinor: minor(r.total_minor), currency: r.currency, serviceTypeId: r.service_type_id, vehicleCategoryId: r.vehicle_category_id }));
  }
  async adminGet(id: string) {
    const v = await this.view(this.ds, id);
    const snap = (await this.ds.query(`SELECT pricing_snapshot, tariff_version_id, cancellation_policy_version_id, user_id FROM quotes WHERE id = $1`, [id]))[0];
    return { ...v, customerId: snap.user_id as string, tariffVersionId: snap.tariff_version_id as string, cancellationPolicyVersionId: snap.cancellation_policy_version_id as string, pricingSnapshot: snap.pricing_snapshot };
  }
}
void notFound; void minorOrNull;
