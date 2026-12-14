import { ConflictException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EntityManager } from 'typeorm';
import { istDate, istDaysInclusive, minor, unprocessable } from '../common';
import { PromotionAdminService, type ValidPromotion } from '../promotions/promotion-admin.service';
import type { JourneyDto } from './journey.dto';
import { calculateFare, PricingError, type BillingBasis, type FareResult, type PackageParams, type TariffParams, type TaxRateParams } from './pricing-engine';

const MAX_JOURNEY_DAYS = 60;

export interface Leg { kind: 'leg' | 'return_leg'; routeId: string; fromPlaceId: string; toPlaceId: string; distanceKmHundredths: bigint; durationMinutes: number }
export interface JourneyContext {
  now: Date; pickupAt: Date; returnAt: Date | null; endAt: Date; days: number; passengerCount: number; largeLuggage: number; smallLuggage: number;
  serviceType: { id: string; code: string; name: string; tripType: string; billingBasis: BillingBasis; requiresReturn: boolean };
  area: { id: string; code: string; name: string; minLeadMinutes: number };
  pickup: { id: string; name: string; address: string | null; lat: number; lng: number };
  drop: { id: string; name: string; address: string | null; lat: number; lng: number } | null;
  legs: Leg[]; outboundRouteId: string | null; distanceKmHundredths: bigint; durationMinutes: number | null;
  pkg: { id: string; name: string; includedHours: number | null; includedKm: number | null; includedDays: number | null; serviceAreaId: string | null; vehicleCategoryId: string | null } | null;
}
export interface CategoryRow {
  id: string; code: string; name: string; vehicleClass: string; status: string; operatingEligibility: string; passengerCapacity: number; minPassengerCapacity: number | null;
  largeLuggageCapacity: number; smallLuggageCapacity: number; acAvailable: boolean; description: string | null;
}
export interface PricedCategory {
  category: CategoryRow; fare: FareResult; tariff: { planId: string; planCode: string; versionId: string; versionNumber: number; contentSha256: string };
  tax: { mode: string; rates: TaxRateParams[] }; promotion: ValidPromotion | null;
}

const hundredths = (s: unknown): bigint => { const [i, f = ''] = String(s).split('.'); return BigInt(i + (f + '00').slice(0, 2)); };
const CAT_COLS = `c.id, c.code, c.name, c.vehicle_class, c.status, c.operating_eligibility, c.passenger_capacity, c.min_passenger_capacity, c.large_luggage_capacity, c.small_luggage_capacity, c.ac_available, c.description`;
const catRow = (r: any): CategoryRow => ({
  id: r.id, code: r.code, name: r.name, vehicleClass: r.vehicle_class, status: r.status, operatingEligibility: r.operating_eligibility, passengerCapacity: r.passenger_capacity,
  minPassengerCapacity: r.min_passenger_capacity ?? null, largeLuggageCapacity: r.large_luggage_capacity, smallLuggageCapacity: r.small_luggage_capacity, acAvailable: r.ac_available, description: r.description ?? null,
});

/**
 * The single place where a journey becomes a price. Used by search, fare estimation and quotation, so the three can never disagree.
 *
 * D-41 (quotation time): only a category that is `active` AND commercially `eligible` (so never draft, inactive or compliance_pending, which
 * covers Bike and Scooty) can be priced, and only when a tariff resolves. A category with no tariff is simply not offered; a price of
 * zero is never substituted. This is NOT an availability check: no vehicle is looked at, held or promised.
 *
 * With `lock` the rows the price depends on are taken FOR SHARE (category, service type, area, route, package, plan, version, promotion), in
 * that order. Administrative changes take the same rows FOR UPDATE, so a quotation is built from one consistent configuration.
 */
@Injectable()
export class PricingService {
  constructor(private readonly config: ConfigService, private readonly promotions: PromotionAdminService) {}

  get taxMode(): 'unconfigured' | 'none' | 'exclusive' { return this.config.get('PRICING_TAX_MODE', 'unconfigured'); }

  /** Steps shared by every category: service type, pickup area, lead time, route legs, package, end time. */
  async prepare(m: EntityManager, j: JourneyDto, lock: boolean): Promise<JourneyContext> {
    const now = new Date();
    const pickupAt = new Date(j.pickupAt);
    const returnAt = j.returnAt ? new Date(j.returnAt) : null;
    if (Number.isNaN(pickupAt.getTime()) || (returnAt && Number.isNaN(returnAt.getTime()))) throw unprocessable('INVALID_JOURNEY', 'a date is not valid');
    const share = lock ? ' FOR SHARE' : '';

    const st = (await m.query(`SELECT id, code, name, trip_type, billing_basis, requires_return, status FROM service_types WHERE id = $1${share}`, [j.serviceTypeId]))[0];
    if (!st || st.status !== 'active') throw unprocessable('SERVICE_TYPE_UNAVAILABLE', 'this service is not available');
    const byPackage = st.billing_basis === 'hourly' || st.billing_basis === 'package';
    if (byPackage && j.dropPlaceId) throw unprocessable('INVALID_JOURNEY', 'this service has no drop-off place');
    if (!byPackage && !j.dropPlaceId) throw unprocessable('INVALID_JOURNEY', 'dropPlaceId is required for this service');
    if (st.requires_return && !returnAt) throw unprocessable('INVALID_JOURNEY', 'returnAt is required for this service');
    if (!st.requires_return && returnAt) throw unprocessable('INVALID_JOURNEY', 'returnAt is not accepted for this service');
    if (j.dropPlaceId && j.dropPlaceId === j.pickupPlaceId) throw unprocessable('INVALID_JOURNEY', 'pickup and drop-off must differ');

    const placeIds = [j.pickupPlaceId, ...(j.dropPlaceId ? [j.dropPlaceId] : [])];
    const places: any[] = await m.query(
      `SELECT id, name, address, ST_Y(location) AS lat, ST_X(location) AS lng FROM places WHERE id = ANY($1::uuid[]) AND is_active AND deleted_at IS NULL${share}`, [placeIds]);
    const place = (id: string) => places.find((p) => p.id === id);
    if (places.length !== placeIds.length) throw unprocessable('PLACE_UNAVAILABLE', 'a selected place is not available');

    const areas: any[] = await m.query(
      `SELECT a.id, a.code, a.name, a.min_lead_time_minutes FROM service_areas a, places p
        WHERE p.id = $1 AND a.status = 'active' AND a.deleted_at IS NULL AND a.effective_from <= $2::timestamptz AND (a.effective_until IS NULL OR a.effective_until > $2::timestamptz)
          AND ST_Covers(a.boundary, p.location) ORDER BY a.code`, [j.pickupPlaceId, pickupAt]);
    if (!areas.length) throw unprocessable('SERVICE_AREA_NOT_COVERED', 'the pickup place is outside the areas we serve');
    if (areas.length > 1) throw unprocessable('SERVICE_AREA_AMBIGUOUS', 'the pickup place falls in more than one service area');
    const area = areas[0];
    if (lock) await m.query(`SELECT 1 FROM service_areas WHERE id = $1 AND status = 'active' FOR SHARE`, [area.id]);
    if (pickupAt.getTime() < now.getTime() + Number(area.min_lead_time_minutes) * 60_000 || pickupAt <= now)
      throw unprocessable('LEAD_TIME_NOT_MET', `the pickup must be at least ${area.min_lead_time_minutes} minutes from now`);

    const legs: Leg[] = []; let pkg: JourneyContext['pkg'] = null; let endAt: Date;
    const routeFor = async (from: string, to: string): Promise<any | null> => (await m.query(
      `SELECT id, distance_km, estimated_duration_minutes FROM routes
        WHERE origin_place_id = $1 AND destination_place_id = $2 AND status = 'active' AND is_available AND deleted_at IS NULL
          AND effective_from <= $3::timestamptz AND (effective_until IS NULL OR effective_until > $3::timestamptz) AND (service_type_id = $4 OR service_type_id IS NULL)
        ORDER BY (service_type_id IS NOT NULL) DESC, id LIMIT 1${share}`, [from, to, pickupAt, st.id]))[0] ?? null;

    if (byPackage) {
      const r = (await m.query(
        `SELECT id, name, included_hours, included_km, included_days, service_area_id, vehicle_category_id FROM travel_packages
          WHERE id = $1 AND service_type_id = $2 AND status = 'active' AND deleted_at IS NULL AND effective_from <= $3::timestamptz AND (effective_until IS NULL OR effective_until > $3::timestamptz)${share}`,
        [j.packageId ?? null, st.id, pickupAt]))[0];
      if (!j.packageId) throw unprocessable('INVALID_JOURNEY', 'packageId is required for this service');
      if (!r || (r.service_area_id && r.service_area_id !== area.id)) throw unprocessable('PACKAGE_NOT_AVAILABLE', 'this package is not available');
      if (r.included_hours == null && r.included_days == null) throw unprocessable('PACKAGE_NOT_AVAILABLE', 'this package has no defined duration');
      pkg = { id: r.id, name: r.name, includedHours: r.included_hours ?? null, includedKm: r.included_km ?? null, includedDays: r.included_days ?? null, serviceAreaId: r.service_area_id ?? null, vehicleCategoryId: r.vehicle_category_id ?? null };
      endAt = new Date(pickupAt.getTime() + (pkg.includedDays ? pkg.includedDays * 24 : pkg.includedHours!) * 3_600_000);
    } else {
      if (j.packageId) throw unprocessable('INVALID_JOURNEY', 'this service has no packages');
      const out = await routeFor(j.pickupPlaceId, j.dropPlaceId!);
      if (!out) throw unprocessable('ROUTE_NOT_AVAILABLE', 'no route is configured between these places');
      legs.push({ kind: 'leg', routeId: out.id, fromPlaceId: j.pickupPlaceId, toPlaceId: j.dropPlaceId!, distanceKmHundredths: hundredths(out.distance_km), durationMinutes: out.estimated_duration_minutes });
      endAt = new Date(pickupAt.getTime() + out.estimated_duration_minutes * 60_000);
      if (st.requires_return) {
        const back = await routeFor(j.dropPlaceId!, j.pickupPlaceId);
        if (!back) throw unprocessable('REVERSE_ROUTE_NOT_CONFIGURED', 'the return route is not configured: a return journey is never priced from the outbound one');
        if (returnAt! < endAt) throw unprocessable('INVALID_JOURNEY', 'returnAt is before the outbound journey ends');
        legs.push({ kind: 'return_leg', routeId: back.id, fromPlaceId: j.dropPlaceId!, toPlaceId: j.pickupPlaceId, distanceKmHundredths: hundredths(back.distance_km), durationMinutes: back.estimated_duration_minutes });
        endAt = new Date(returnAt!.getTime() + back.estimated_duration_minutes * 60_000);
      }
    }
    const days = istDaysInclusive(pickupAt, endAt);
    if (days > MAX_JOURNEY_DAYS) throw unprocessable('JOURNEY_TOO_LONG', `a journey can span at most ${MAX_JOURNEY_DAYS} days`);
    const p = place(j.pickupPlaceId); const d = j.dropPlaceId ? place(j.dropPlaceId) : null;
    const pl = (x: any) => ({ id: x.id, name: x.name, address: x.address ?? null, lat: Number(x.lat), lng: Number(x.lng) });
    return {
      now, pickupAt, returnAt, endAt, days, passengerCount: j.passengerCount, largeLuggage: j.largeLuggageCount ?? 0, smallLuggage: j.smallLuggageCount ?? 0,
      serviceType: { id: st.id, code: st.code, name: st.name, tripType: st.trip_type, billingBasis: st.billing_basis, requiresReturn: st.requires_return },
      area: { id: area.id, code: area.code, name: area.name, minLeadMinutes: Number(area.min_lead_time_minutes) }, pickup: pl(p), drop: d ? pl(d) : null, legs,
      outboundRouteId: legs[0]?.routeId ?? null, distanceKmHundredths: legs.reduce((a, l) => a + l.distanceKmHundredths, 0n),
      durationMinutes: legs.length ? legs.reduce((a, l) => a + l.durationMinutes, 0) : null, pkg,
    };
  }

  /** Categories that could carry this passenger and luggage load, in catalogue order. D-41 filters here: only active + eligible rows exist for the caller. */
  async candidates(m: EntityManager, c: JourneyContext): Promise<CategoryRow[]> {
    const rows = await m.query(
      `SELECT ${CAT_COLS} FROM vehicle_categories c
        WHERE c.deleted_at IS NULL AND c.status = 'active' AND c.operating_eligibility = 'eligible' AND c.passenger_capacity >= $1
          AND c.large_luggage_capacity >= $2 AND c.small_luggage_capacity >= $3
        ORDER BY c.rank_order, c.display_order, c.name, c.id`, [c.passengerCount, c.largeLuggage, c.smallLuggage]);
    return rows.map(catRow);
  }

  /** One category for an estimate or quotation: refused with the same code whatever the reason (draft, inactive, compliance_pending, unknown). */
  async category(m: EntityManager, c: JourneyContext, id: string, lock: boolean): Promise<CategoryRow> {
    const r = (await m.query(`SELECT ${CAT_COLS} FROM vehicle_categories c WHERE c.id = $1 AND c.deleted_at IS NULL${lock ? ' FOR SHARE' : ''}`, [id]))[0];
    if (!r || r.status !== 'active' || r.operating_eligibility !== 'eligible') throw unprocessable('CATEGORY_NOT_OFFERABLE', 'this vehicle category cannot be offered');
    if (c.passengerCount > r.passenger_capacity) throw unprocessable('CAPACITY_EXCEEDED', `this category carries at most ${r.passenger_capacity} passengers`);
    if (c.largeLuggage > r.large_luggage_capacity || c.smallLuggage > r.small_luggage_capacity) throw unprocessable('LUGGAGE_EXCEEDED', 'the luggage does not fit this category');
    if (c.pkg?.vehicleCategoryId && c.pkg.vehicleCategoryId !== id) throw unprocessable('PACKAGE_NOT_AVAILABLE', 'this package is not offered for this category');
    return catRow(r);
  }

  /** Resolves the single applicable published tariff. Specificity order: route, package, category, area; then priority; a tie fails closed. */
  async tariff(m: EntityManager, c: JourneyContext, categoryId: string, lock: boolean) {
    const rows: any[] = await m.query(
      `SELECT pl.id AS plan_id, pl.code AS plan_code, pl.priority, (pl.route_id IS NOT NULL) AS s_route, (pl.package_id IS NOT NULL) AS s_pkg, (pl.vehicle_category_id IS NOT NULL) AS s_cat, (pl.service_area_id IS NOT NULL) AS s_area,
              v.id AS version_id, v.version_number, v.content_sha256, v.base_fare_minor, v.per_km_minor, v.per_hour_minor, v.minimum_billing_minor, v.included_km, v.included_hours, v.min_km_per_day,
              v.extra_km_minor, v.extra_hour_minor, v.driver_allowance_per_day_minor, to_char(v.night_window_start,'HH24:MI') AS nws, to_char(v.night_window_end,'HH24:MI') AS nwe, v.night_charge_minor,
              v.waiting_free_minutes, v.waiting_per_minute_minor, v.toll_handling, v.parking_handling, v.platform_fee_minor
         FROM tariff_plans pl JOIN tariff_versions v ON v.tariff_plan_id = pl.id
        WHERE pl.status = 'active' AND pl.deleted_at IS NULL AND v.status = 'published' AND v.validity @> $1::timestamptz AND pl.service_type_id = $2
          AND (pl.service_area_id IS NULL OR pl.service_area_id = $3) AND (pl.vehicle_category_id IS NULL OR pl.vehicle_category_id = $4)
          AND (pl.route_id IS NULL OR pl.route_id = $5) AND (pl.package_id IS NULL OR pl.package_id = $6)
        ORDER BY s_route DESC, s_pkg DESC, s_cat DESC, s_area DESC, pl.priority DESC, pl.id LIMIT 2`,
      [c.pickupAt, c.serviceType.id, c.area.id, categoryId, c.outboundRouteId, c.pkg?.id ?? null]);
    if (!rows.length) throw unprocessable('TARIFF_NOT_CONFIGURED', 'no price is configured for this journey');
    const [a, b] = rows;
    if (b && a.s_route === b.s_route && a.s_pkg === b.s_pkg && a.s_cat === b.s_cat && a.s_area === b.s_area && a.priority === b.priority)
      throw unprocessable('TARIFF_AMBIGUOUS', 'more than one tariff applies equally: the configuration must be corrected');
    if (lock) {
      await m.query(`SELECT 1 FROM tariff_plans WHERE id = $1 AND status = 'active' FOR SHARE`, [a.plan_id]);
      const v = (await m.query(`SELECT status FROM tariff_versions WHERE id = $1 FOR SHARE`, [a.version_id]))[0];
      if (v?.status !== 'published') throw new ConflictException({ message: 'CONFIGURATION_CHANGED: the price changed while it was being prepared, please retry', code: 'CONFIGURATION_CHANGED' });
    }
    const params: TariffParams = {
      baseFareMinor: BigInt(a.base_fare_minor), perKmMinor: BigInt(a.per_km_minor), perHourMinor: BigInt(a.per_hour_minor), minimumBillingMinor: BigInt(a.minimum_billing_minor),
      includedKm: a.included_km, includedHours: a.included_hours, minKmPerDay: a.min_km_per_day, extraKmMinor: BigInt(a.extra_km_minor), extraHourMinor: BigInt(a.extra_hour_minor),
      driverAllowancePerDayMinor: BigInt(a.driver_allowance_per_day_minor), nightWindowStart: a.nws ?? null, nightWindowEnd: a.nwe ?? null, nightChargeMinor: BigInt(a.night_charge_minor),
      waitingFreeMinutes: a.waiting_free_minutes, waitingPerMinuteMinor: BigInt(a.waiting_per_minute_minor), tollHandling: a.toll_handling, parkingHandling: a.parking_handling,
      platformFeeMinor: BigInt(a.platform_fee_minor),
    };
    return { params, meta: { planId: a.plan_id as string, planCode: a.plan_code as string, versionId: a.version_id as string, versionNumber: a.version_number as number, contentSha256: a.content_sha256 as string } };
  }

  /** Tax treatment for the pickup date. Fails closed: no mode, or `exclusive` with no active rate, means no price. */
  async taxFor(m: EntityManager, c: JourneyContext): Promise<{ mode: 'none' | 'exclusive'; rates: TaxRateParams[] }> {
    const mode = this.taxMode;
    if (mode === 'unconfigured') throw unprocessable('TAX_NOT_CONFIGURED', 'tax treatment has not been configured');
    if (mode === 'none') return { mode, rates: [] };
    const rates: any[] = await m.query(
      `SELECT id, code, name, rate_bps FROM tax_rates WHERE status = 'active' AND effective_from <= $1::date AND (effective_until IS NULL OR effective_until > $1::date) ORDER BY code, id`, [istDate(c.pickupAt)]);
    if (!rates.length) throw unprocessable('TAX_NOT_CONFIGURED', 'no tax rate is active for the pickup date');
    return { mode, rates: rates.map((r) => ({ id: r.id, code: r.code, name: r.name, rateBps: r.rate_bps })) };
  }

  /** Price one category for a prepared journey. */
  async price(m: EntityManager, c: JourneyContext, cat: CategoryRow, opts: { lock: boolean; promotionCode?: string; userId?: string }): Promise<PricedCategory> {
    const { params, meta } = await this.tariff(m, c, cat.id, opts.lock);
    const tax = await this.taxFor(m, c);
    let promotion: ValidPromotion | null = null;
    if (opts.promotionCode) {
      promotion = await this.promotions.validateForQuote(m, opts.promotionCode, { userId: opts.userId ?? '', serviceAreaId: c.area.id, vehicleCategoryId: cat.id, serviceTypeId: c.serviceType.id, routeId: c.outboundRouteId, at: c.now }, opts.lock);
    }
    const pk: PackageParams | null = c.pkg ? { name: c.pkg.name, includedHours: c.pkg.includedHours, includedKm: c.pkg.includedKm, includedDays: c.pkg.includedDays } : null;
    try {
      const fare = calculateFare({
        billingBasis: c.serviceType.billingBasis, tariff: params, package: pk, distanceKmHundredths: c.distanceKmHundredths, pickupAt: c.pickupAt, endAt: c.endAt, days: c.days,
        taxMode: tax.mode, taxRates: tax.rates, promotion: promotion && { id: promotion.id, code: promotion.code, discountType: promotion.discountType, discountBps: promotion.discountBps, discountAmountMinor: promotion.discountAmountMinor, maxDiscountMinor: promotion.maxDiscountMinor, minBookingAmountMinor: promotion.minBookingAmountMinor },
      });
      return { category: cat, fare, tariff: meta, tax, promotion };
    } catch (e) {
      if (e instanceof PricingError) throw new UnprocessableEntityException({ message: e.message, code: e.code });
      throw e;
    }
  }

  /** JSON-safe fare for responses: integers in paise, no bigint. */
  fareDto(f: FareResult) {
    return {
      currency: f.currency, subtotalMinor: minor(f.subtotalMinor), discountMinor: minor(f.discountMinor), taxMinor: minor(f.taxMinor), totalMinor: minor(f.totalMinor),
      lines: f.lines.map((l) => ({ componentCode: l.componentCode, lineKind: l.lineKind, chargeStatus: l.chargeStatus, countsTowardTotal: l.countsTowardTotal, description: l.description, quantity: l.quantity, unitAmountMinor: minor(l.unitAmountMinor), amountMinor: minor(l.amountMinor) })),
    };
  }
}
