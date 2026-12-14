import { ConflictException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { returnedRows } from '../../auth/crypto/db-rows';
import { FleetAuditService } from '../../fleet/fleet-audit.service';
import { mapFleetDbError } from '../../fleet/fleet-db-errors';
import { badRequest, iso, like, notFound, unprocessable } from '../common';
import { binder, pageLimit, pageOf } from '../query';
import type {
  CreateCityDto, CreatePackageDto, CreatePlaceDto, CreateRouteDto, CreateServiceAreaDto, CreateServiceTypeDto, CreateStateDto, GeoJsonDto, PackageQuery,
  PlaceQuery, RouteQuery, ServiceAreaQuery, ServiceTypeQuery, UpdatePackageDto, UpdatePlaceDto, UpdateRouteDto, UpdateServiceAreaDto, UpdateServiceTypeDto,
  CityQuery, StateQuery,
} from './catalogue.dto';

const MAX_GEOJSON_BYTES = 200_000;
const dirOf = (o?: string) => ((o ?? 'asc') === 'desc' ? 'DESC' : 'ASC');

/**
 * Administration of the commercial catalogue: service types, states and cities, service areas, places, routes and travel packages.
 * Every write runs in one transaction with its audit row (and, for lifecycle changes, its outbox event). Rows are locked FOR UPDATE
 * before they change. Nothing is deleted: `inactive` withholds a record from NEW quotations while history stays readable.
 * No pricing lives here (see TariffAdminService) and nothing here cancels or alters an existing booking or quote.
 */
@Injectable()
export class CatalogueAdminService {
  private readonly maxPage: number;
  constructor(private readonly ds: DataSource, private readonly audit: FleetAuditService, config: ConfigService) {
    this.maxPage = Math.min(100, Math.max(1, Number(config.get('ADMIN_LIST_MAX_PAGE_SIZE', 100)) || 100));
  }

  private async write<T>(fn: (m: EntityManager) => Promise<T>): Promise<T> {
    try { return await this.ds.transaction(fn); } catch (e) { return mapFleetDbError(e); }
  }
  private rec(m: EntityManager, p: AuthPrincipal, ctx: ClientContext, action: string, entityType: string, id: string, before?: Record<string, unknown>, after?: Record<string, unknown>, reason?: string) {
    return this.audit.record(m, { action: `commercial.${action}`, actorUserId: p.userId, entityType, entityId: id, before, after, reason: reason ?? null, ctx });
  }
  private window(from: string | undefined, until: string | null | undefined, cur?: { from: Date; until: Date | null }) {
    const f = from ? new Date(from) : cur?.from ?? new Date();
    const u = until === undefined ? cur?.until ?? null : until === null ? null : new Date(until);
    if (u && u <= f) throw unprocessable('INVALID_EFFECTIVE_PERIOD', 'effectiveUntil must be after effectiveFrom');
    return { f, u };
  }

  /* ============================================================ service types */
  private stDto = (r: any) => ({ id: r.id, code: r.code, name: r.name, tripType: r.trip_type, billingBasis: r.billing_basis, requiresReturn: r.requires_return, description: r.description ?? null, displayOrder: Number(r.display_order), status: r.status });
  private ST = 't.id, t.code, t.name, t.trip_type, t.billing_basis, t.requires_return, t.description, t.display_order, t.status';

  listServiceTypes(q: ServiceTypeQuery) {
    const vals: unknown[] = []; const b = binder(vals); const where: string[] = [];
    if (q.q) where.push(`(t.name ILIKE ${b(`%${like(q.q)}%`)} OR t.code ILIKE $${vals.length})`);
    if (q.status) where.push(`t.status = ${b(q.status)}`);
    const col = { displayOrder: 't.display_order', name: 't.name', code: 't.code' }[q.sortBy ?? 'displayOrder'];
    return pageOf(this.ds, { select: this.ST, from: 'service_types t', where, vals, orderBy: `${col} ${dirOf(q.sortOrder)}`, page: q.page, limit: pageLimit(q.limit, this.maxPage) }, this.stDto);
  }
  async getServiceType(id: string) {
    const r = (await this.ds.query(`SELECT ${this.ST} FROM service_types t WHERE t.id = $1`, [id]))[0];
    if (!r) throw notFound('Service type', 'SERVICE_TYPE_NOT_FOUND');
    return this.stDto(r);
  }
  createServiceType(p: AuthPrincipal, dto: CreateServiceTypeDto, ctx: ClientContext) {
    if ((dto.billingBasis === 'multi_day') !== (dto.tripType === 'multi_day')) throw unprocessable('SERVICE_TYPE_INCONSISTENT', 'billingBasis multi_day belongs to tripType multi_day only');
    return this.write(async (m) => {
      const r = (await m.query(
        `INSERT INTO service_types (code, name, trip_type, billing_basis, requires_return, description, display_order, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'inactive') RETURNING id`,
        [dto.code, dto.name, dto.tripType, dto.billingBasis, dto.requiresReturn ?? (dto.tripType === 'round_trip' || dto.tripType === 'multi_day'), dto.description ?? null, dto.displayOrder ?? 0]))[0];
      await this.rec(m, p, ctx, 'service_type.created', 'service_type', r.id, undefined, { tripType: dto.tripType, billingBasis: dto.billingBasis, status: 'inactive' });
      return this.stDto((await m.query(`SELECT ${this.ST} FROM service_types t WHERE t.id = $1`, [r.id]))[0]);
    });
  }
  updateServiceType(p: AuthPrincipal, id: string, dto: UpdateServiceTypeDto, ctx: ClientContext) {
    return this.write(async (m) => {
      const cur = (await m.query(`SELECT id FROM service_types WHERE id = $1 FOR UPDATE`, [id]))[0];
      if (!cur) throw notFound('Service type', 'SERVICE_TYPE_NOT_FOUND');
      const sets: string[] = []; const vals: unknown[] = [id]; const fields: string[] = [];
      for (const [k, c] of [['name', 'name'], ['description', 'description'], ['displayOrder', 'display_order']] as const) {
        if ((dto as any)[k] !== undefined) { vals.push((dto as any)[k]); sets.push(`${c} = $${vals.length}`); fields.push(k); }
      }
      if (!sets.length) throw badRequest('NO_CHANGES', 'no editable field was supplied');
      await m.query(`UPDATE service_types SET ${sets.join(', ')} WHERE id = $1`, vals);
      await this.rec(m, p, ctx, 'service_type.updated', 'service_type', id, undefined, { fields });
      return this.stDto((await m.query(`SELECT ${this.ST} FROM service_types t WHERE t.id = $1`, [id]))[0]);
    });
  }
  setServiceTypeStatus(p: AuthPrincipal, id: string, to: 'active' | 'inactive', reason: string | undefined, ctx: ClientContext) {
    return this.write(async (m) => {
      const cur = (await m.query(`SELECT status FROM service_types WHERE id = $1 FOR UPDATE`, [id]))[0];
      if (!cur) throw notFound('Service type', 'SERVICE_TYPE_NOT_FOUND');
      if (cur.status === to) throw new ConflictException({ message: `INVALID_STATUS_TRANSITION: the service type is already ${to}`, code: 'INVALID_STATUS_TRANSITION' });
      await m.query(`UPDATE service_types SET status = $2 WHERE id = $1`, [id, to]);
      await this.rec(m, p, ctx, `service_type.${to === 'active' ? 'activated' : 'deactivated'}`, 'service_type', id, { status: cur.status }, { status: to }, reason);
      await this.audit.publish(m, 'commercial.service_type.status_changed', 'service_type', id, { status: to });
      return this.stDto((await m.query(`SELECT ${this.ST} FROM service_types t WHERE t.id = $1`, [id]))[0]);
    });
  }

  /* ============================================================ states and cities */
  async listStates(q: StateQuery) {
    const vals: unknown[] = []; const b = binder(vals); const where: string[] = [];
    if (q.q) where.push(`t.name ILIKE ${b(`%${like(q.q)}%`)}`);
    return pageOf(this.ds, { select: 't.id, t.name, t.code, t.gst_state_code, t.is_active', from: 'states t', where, vals, orderBy: `t.name ${dirOf(q.sortOrder)}`, page: q.page, limit: pageLimit(q.limit, this.maxPage) },
      (r) => ({ id: r.id, name: r.name, code: r.code ?? null, gstStateCode: r.gst_state_code ?? null, isActive: r.is_active }));
  }
  createState(p: AuthPrincipal, dto: CreateStateDto, ctx: ClientContext) {
    return this.write(async (m) => {
      const c = (await m.query(`SELECT id FROM countries WHERE iso2 = 'IN'`))[0];
      if (!c) throw unprocessable('COUNTRY_NOT_CONFIGURED', 'the reference country (India) is not seeded');
      const r = (await m.query(`INSERT INTO states (country_id, name, code, gst_state_code) VALUES ($1,$2,$3,$4) RETURNING id, name, code, gst_state_code, is_active`, [c.id, dto.name, dto.code ?? null, dto.gstStateCode ?? null]))[0];
      await this.rec(m, p, ctx, 'state.created', 'state', r.id, undefined, { isActive: true });
      return { id: r.id, name: r.name, code: r.code ?? null, gstStateCode: r.gst_state_code ?? null, isActive: r.is_active };
    });
  }
  async listCities(q: CityQuery) {
    const vals: unknown[] = []; const b = binder(vals); const where: string[] = [];
    if (q.q) where.push(`t.name ILIKE ${b(`%${like(q.q)}%`)}`);
    if (q.stateId) where.push(`t.state_id = ${b(q.stateId)}`);
    return pageOf(this.ds, { select: 't.id, t.state_id, t.name, t.timezone, t.is_active, ST_Y(t.location) AS lat, ST_X(t.location) AS lng', from: 'cities t', where, vals, orderBy: `t.name ${dirOf(q.sortOrder)}`, page: q.page, limit: pageLimit(q.limit, this.maxPage) },
      (r) => ({ id: r.id, stateId: r.state_id, name: r.name, timezone: r.timezone, isActive: r.is_active, latitude: r.lat ?? null, longitude: r.lng ?? null }));
  }
  createCity(p: AuthPrincipal, dto: CreateCityDto, ctx: ClientContext) {
    if ((dto.latitude === undefined) !== (dto.longitude === undefined)) throw unprocessable('INVALID_COORDINATES', 'latitude and longitude must be supplied together');
    return this.write(async (m) => {
      if (!(await m.query(`SELECT 1 FROM states WHERE id = $1 AND is_active`, [dto.stateId])).length) throw notFound('State', 'STATE_NOT_FOUND');
      const r = (await m.query(
        `INSERT INTO cities (state_id, name, location) VALUES ($1,$2, CASE WHEN $3::float8 IS NULL THEN NULL ELSE ST_SetSRID(ST_MakePoint($4::float8,$3::float8),4326) END)
         RETURNING id, state_id, name, timezone, is_active`, [dto.stateId, dto.name, dto.latitude ?? null, dto.longitude ?? null]))[0];
      await this.rec(m, p, ctx, 'city.created', 'city', r.id, undefined, { isActive: true });
      return { id: r.id, stateId: r.state_id, name: r.name, timezone: r.timezone, isActive: r.is_active, latitude: dto.latitude ?? null, longitude: dto.longitude ?? null };
    });
  }
  setCityActive(p: AuthPrincipal, id: string, isActive: boolean, ctx: ClientContext) {
    return this.write(async (m) => {
      const r = returnedRows(await m.query(`UPDATE cities SET is_active = $2 WHERE id = $1 RETURNING id, state_id, name, timezone, is_active`, [id, isActive]))[0];
      if (!r) throw notFound('City', 'CITY_NOT_FOUND');
      await this.rec(m, p, ctx, 'city.updated', 'city', id, undefined, { isActive });
      return { id: r.id, stateId: r.state_id, name: r.name, timezone: r.timezone, isActive: r.is_active };
    });
  }

  /* ============================================================ service areas */
  /** Validates a GeoJSON polygon in PostGIS and returns its WKB hex (SRID 4326, MultiPolygon). Never trusts client geometry. */
  private async geometry(m: EntityManager, g: GeoJsonDto): Promise<string> {
    const text = JSON.stringify({ type: g.type, coordinates: g.coordinates });
    if (Buffer.byteLength(text) > MAX_GEOJSON_BYTES) throw unprocessable('INVALID_GEOMETRY', 'the boundary is too large');
    let row: any;
    try {
      await m.query('SAVEPOINT geom');
      row = (await m.query(
        `SELECT ST_IsValid(g) AS ok, ST_IsValidReason(g) AS why, GeometryType(g) AS gt, ST_XMin(g) >= -180 AND ST_XMax(g) <= 180 AND ST_YMin(g) >= -90 AND ST_YMax(g) <= 90 AS in_range,
                ST_Area(g::geography) AS area, encode(ST_AsEWKB(g), 'hex') AS hex
           FROM (SELECT ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON($1::text), 4326)) AS g) x`, [text]))[0];
      await m.query('RELEASE SAVEPOINT geom');
    } catch {
      await m.query('ROLLBACK TO SAVEPOINT geom');
      throw unprocessable('INVALID_GEOMETRY', 'the boundary is not valid GeoJSON');
    }
    if (row.gt !== 'MULTIPOLYGON') throw unprocessable('INVALID_GEOMETRY', 'the boundary must be a Polygon or MultiPolygon');
    if (!row.ok) throw unprocessable('INVALID_GEOMETRY', `the boundary is not a valid polygon (${String(row.why).replace(/\[.*\]/, '').trim()})`);
    if (!row.in_range) throw unprocessable('INVALID_GEOMETRY', 'coordinates must be [longitude, latitude] within -180..180 and -90..90');
    if (!(Number(row.area) > 0)) throw unprocessable('INVALID_GEOMETRY', 'the boundary has no area');
    return row.hex as string;
  }
  private SA = `t.id, t.city_id, t.code, t.name, t.status, t.min_lead_time_minutes, t.pre_buffer_minutes, t.post_buffer_minutes, t.book_now_enabled, t.effective_from, t.effective_until`;
  private saDto = (r: any) => ({
    id: r.id, cityId: r.city_id, code: r.code, name: r.name, status: r.status, minLeadTimeMinutes: r.min_lead_time_minutes, preBufferMinutes: r.pre_buffer_minutes,
    postBufferMinutes: r.post_buffer_minutes, bookNowEnabled: r.book_now_enabled, effectiveFrom: iso(r.effective_from)!, effectiveUntil: iso(r.effective_until),
    ...(r.boundary ? { boundary: JSON.parse(r.boundary) } : {}),
  });
  listServiceAreas(q: ServiceAreaQuery) {
    const vals: unknown[] = []; const b = binder(vals); const where = ['t.deleted_at IS NULL'];
    if (q.q) where.push(`(t.name ILIKE ${b(`%${like(q.q)}%`)} OR t.code ILIKE $${vals.length})`);
    if (q.status) where.push(`t.status = ${b(q.status)}`);
    if (q.cityId) where.push(`t.city_id = ${b(q.cityId)}`);
    const col = { name: 't.name', code: 't.code', createdAt: 't.created_at' }[q.sortBy ?? 'name'];
    return pageOf(this.ds, { select: this.SA, from: 'service_areas t', where, vals, orderBy: `${col} ${dirOf(q.sortOrder)}`, page: q.page, limit: pageLimit(q.limit, this.maxPage) }, this.saDto);
  }
  async getServiceArea(id: string) {
    const r = (await this.ds.query(`SELECT ${this.SA}, ST_AsGeoJSON(t.boundary, 6) AS boundary FROM service_areas t WHERE t.id = $1 AND t.deleted_at IS NULL`, [id]))[0];
    if (!r) throw notFound('Service area', 'SERVICE_AREA_NOT_FOUND');
    return this.saDto(r);
  }
  createServiceArea(p: AuthPrincipal, dto: CreateServiceAreaDto, ctx: ClientContext) {
    return this.write(async (m) => {
      if (!(await m.query(`SELECT 1 FROM cities WHERE id = $1`, [dto.cityId])).length) throw notFound('City', 'CITY_NOT_FOUND');
      const hex = await this.geometry(m, dto.boundary);
      const { f, u } = this.window(dto.effectiveFrom, dto.effectiveUntil);
      const r = (await m.query(
        `INSERT INTO service_areas (city_id, code, name, boundary, min_lead_time_minutes, pre_buffer_minutes, post_buffer_minutes, book_now_enabled, status, effective_from, effective_until)
         VALUES ($1,$2,$3, ST_GeomFromEWKB(decode($4,'hex')), $5,$6,$7,$8,'draft',$9,$10) RETURNING id`,
        [dto.cityId, dto.code, dto.name, hex, dto.minLeadTimeMinutes ?? 0, dto.preBufferMinutes ?? 0, dto.postBufferMinutes ?? 0, dto.bookNowEnabled ?? false, f, u]))[0];
      await this.rec(m, p, ctx, 'service_area.created', 'service_area', r.id, undefined, { status: 'draft' });
      return this.saDto((await m.query(`SELECT ${this.SA}, ST_AsGeoJSON(t.boundary, 6) AS boundary FROM service_areas t WHERE t.id = $1`, [r.id]))[0]);
    });
  }
  updateServiceArea(p: AuthPrincipal, id: string, dto: UpdateServiceAreaDto, ctx: ClientContext) {
    return this.write(async (m) => {
      const cur = (await m.query(`SELECT status, effective_from, effective_until FROM service_areas WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id]))[0];
      if (!cur) throw notFound('Service area', 'SERVICE_AREA_NOT_FOUND');
      if (cur.status === 'active' && dto.boundary) throw new ConflictException({ message: 'SERVICE_AREA_ACTIVE: deactivate the area before changing its boundary', code: 'SERVICE_AREA_ACTIVE' });
      const sets: string[] = []; const vals: unknown[] = [id]; const fields: string[] = [];
      const set = (col: string, v: unknown, name: string, expr?: string) => { vals.push(v); sets.push(`${col} = ${expr ? expr.replace('$$', `$${vals.length}`) : `$${vals.length}`}`); fields.push(name); };
      if (dto.name !== undefined) set('name', dto.name, 'name');
      if (dto.boundary) set('boundary', await this.geometry(m, dto.boundary), 'boundary', `ST_GeomFromEWKB(decode($$,'hex'))`);
      if (dto.minLeadTimeMinutes !== undefined) set('min_lead_time_minutes', dto.minLeadTimeMinutes, 'minLeadTimeMinutes');
      if (dto.preBufferMinutes !== undefined) set('pre_buffer_minutes', dto.preBufferMinutes, 'preBufferMinutes');
      if (dto.postBufferMinutes !== undefined) set('post_buffer_minutes', dto.postBufferMinutes, 'postBufferMinutes');
      if (dto.bookNowEnabled !== undefined) set('book_now_enabled', dto.bookNowEnabled, 'bookNowEnabled');
      if (dto.effectiveFrom !== undefined || dto.effectiveUntil !== undefined) {
        const { f, u } = this.window(dto.effectiveFrom, dto.effectiveUntil, { from: cur.effective_from, until: cur.effective_until });
        set('effective_from', f, 'effectiveFrom'); set('effective_until', u, 'effectiveUntil');
      }
      if (!sets.length) throw badRequest('NO_CHANGES', 'no editable field was supplied');
      await m.query(`UPDATE service_areas SET ${sets.join(', ')} WHERE id = $1`, vals);
      await this.rec(m, p, ctx, 'service_area.updated', 'service_area', id, undefined, { fields });
      return this.saDto((await m.query(`SELECT ${this.SA}, ST_AsGeoJSON(t.boundary, 6) AS boundary FROM service_areas t WHERE t.id = $1`, [id]))[0]);
    });
  }
  setServiceAreaStatus(p: AuthPrincipal, id: string, to: 'active' | 'inactive', reason: string | undefined, ctx: ClientContext) {
    return this.write(async (m) => {
      const cur = (await m.query(`SELECT status, city_id, code FROM service_areas WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id]))[0];
      if (!cur) throw notFound('Service area', 'SERVICE_AREA_NOT_FOUND');
      if (cur.status === to || (to === 'inactive' && cur.status === 'draft')) throw new ConflictException({ message: `INVALID_STATUS_TRANSITION: cannot move a ${cur.status} service area to ${to}`, code: 'INVALID_STATUS_TRANSITION' });
      if (to === 'active') {
        if (!(await m.query(`SELECT 1 FROM cities WHERE id = $1 AND is_active`, [cur.city_id])).length) throw unprocessable('CITY_INACTIVE', 'the city of this service area is inactive');
        await m.query(`SELECT pg_advisory_xact_lock(hashtext('service_area_activation'))`);
        const clash = (await m.query(
          `SELECT o.code FROM service_areas o, service_areas me WHERE me.id = $1 AND o.id <> me.id AND o.status = 'active' AND o.deleted_at IS NULL
              AND o.boundary && me.boundary AND ST_Relate(o.boundary, me.boundary, 'T********') LIMIT 1`, [id]))[0];
        if (clash) throw new ConflictException({ message: `SERVICE_AREA_OVERLAP: the boundary overlaps the active service area ${clash.code}`, code: 'SERVICE_AREA_OVERLAP' });
      }
      await m.query(`UPDATE service_areas SET status = $2 WHERE id = $1`, [id, to]);
      await this.rec(m, p, ctx, `service_area.${to === 'active' ? 'activated' : 'deactivated'}`, 'service_area', id, { status: cur.status }, { status: to }, reason);
      await this.audit.publish(m, 'commercial.service_area.status_changed', 'service_area', id, { status: to });
      return this.saDto((await m.query(`SELECT ${this.SA} FROM service_areas t WHERE t.id = $1`, [id]))[0]);
    });
  }

  /* ============================================================ places */
  private PL = `t.id, t.place_type, t.name, t.code, t.address, t.city_id, ST_Y(t.location) AS lat, ST_X(t.location) AS lng, t.is_active`;
  private plDto = (r: any) => ({ id: r.id, placeType: r.place_type, name: r.name, code: r.code ?? null, address: r.address ?? null, cityId: r.city_id ?? null, latitude: Number(r.lat), longitude: Number(r.lng), isActive: r.is_active });
  listPlaces(q: PlaceQuery) {
    const vals: unknown[] = []; const b = binder(vals); const where = ['t.deleted_at IS NULL'];
    if (q.q) where.push(`(t.name ILIKE ${b(`%${like(q.q)}%`)} OR t.code ILIKE $${vals.length})`);
    if (q.placeType) where.push(`t.place_type = ${b(q.placeType)}`);
    if (q.cityId) where.push(`t.city_id = ${b(q.cityId)}`);
    if (q.isActive !== undefined) where.push(`t.is_active = ${b(q.isActive)}`);
    return pageOf(this.ds, { select: this.PL, from: 'places t', where, vals, orderBy: `t.name ${dirOf(q.sortOrder)}`, page: q.page, limit: pageLimit(q.limit, this.maxPage) }, this.plDto);
  }
  async getPlace(id: string) {
    const r = (await this.ds.query(`SELECT ${this.PL} FROM places t WHERE t.id = $1 AND t.deleted_at IS NULL`, [id]))[0];
    if (!r) throw notFound('Place', 'PLACE_NOT_FOUND');
    return this.plDto(r);
  }
  createPlace(p: AuthPrincipal, dto: CreatePlaceDto, ctx: ClientContext) {
    return this.write(async (m) => {
      if (dto.cityId && !(await m.query(`SELECT 1 FROM cities WHERE id = $1`, [dto.cityId])).length) throw notFound('City', 'CITY_NOT_FOUND');
      const r = (await m.query(
        `INSERT INTO places (city_id, place_type, name, code, address, location) VALUES ($1,$2,$3,$4,$5, ST_SetSRID(ST_MakePoint($6::float8,$7::float8),4326)) RETURNING id`,
        [dto.cityId ?? null, dto.placeType, dto.name, dto.code ?? null, dto.address ?? null, dto.longitude, dto.latitude]))[0];
      await this.rec(m, p, ctx, 'place.created', 'place', r.id, undefined, { placeType: dto.placeType });
      return this.plDto((await m.query(`SELECT ${this.PL} FROM places t WHERE t.id = $1`, [r.id]))[0]);
    });
  }
  updatePlace(p: AuthPrincipal, id: string, dto: UpdatePlaceDto, ctx: ClientContext) {
    if ((dto.latitude === undefined) !== (dto.longitude === undefined)) throw unprocessable('INVALID_COORDINATES', 'latitude and longitude must be supplied together');
    return this.write(async (m) => {
      if (!(await m.query(`SELECT 1 FROM places WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id])).length) throw notFound('Place', 'PLACE_NOT_FOUND');
      const sets: string[] = []; const vals: unknown[] = [id]; const fields: string[] = [];
      const set = (col: string, v: unknown, name: string) => { vals.push(v); sets.push(`${col} = $${vals.length}`); fields.push(name); };
      if (dto.name !== undefined) set('name', dto.name, 'name');
      if (dto.address !== undefined) set('address', dto.address, 'address');
      if (dto.cityId !== undefined) {
        if (!(await m.query(`SELECT 1 FROM cities WHERE id = $1`, [dto.cityId])).length) throw notFound('City', 'CITY_NOT_FOUND');
        set('city_id', dto.cityId, 'cityId');
      }
      if (dto.isActive !== undefined) set('is_active', dto.isActive, 'isActive');
      if (dto.latitude !== undefined) { vals.push(dto.longitude, dto.latitude); sets.push(`location = ST_SetSRID(ST_MakePoint($${vals.length - 1}::float8, $${vals.length}::float8), 4326)`); fields.push('location'); }
      if (!sets.length) throw badRequest('NO_CHANGES', 'no editable field was supplied');
      await m.query(`UPDATE places SET ${sets.join(', ')} WHERE id = $1`, vals);
      await this.rec(m, p, ctx, 'place.updated', 'place', id, undefined, { fields });
      return this.plDto((await m.query(`SELECT ${this.PL} FROM places t WHERE t.id = $1`, [id]))[0]);
    });
  }

  /* ============================================================ routes */
  private RT = `t.id, t.origin_place_id, o.name AS origin_name, t.destination_place_id, d.name AS dest_name, t.service_type_id, t.distance_km, t.estimated_duration_minutes, t.status, t.effective_from, t.effective_until`;
  private RT_FROM = `routes t JOIN places o ON o.id = t.origin_place_id JOIN places d ON d.id = t.destination_place_id`;
  private rtDto = (r: any) => ({
    id: r.id, originPlaceId: r.origin_place_id, originName: r.origin_name, destinationPlaceId: r.destination_place_id, destinationName: r.dest_name, serviceTypeId: r.service_type_id ?? null,
    distanceKm: Number(r.distance_km), durationMinutes: r.estimated_duration_minutes, status: r.status, effectiveFrom: iso(r.effective_from)!, effectiveUntil: iso(r.effective_until),
  });
  listRoutes(q: RouteQuery) {
    const vals: unknown[] = []; const b = binder(vals); const where = ['t.deleted_at IS NULL'];
    if (q.q) where.push(`(o.name ILIKE ${b(`%${like(q.q)}%`)} OR d.name ILIKE $${vals.length})`);
    if (q.status) where.push(`t.status = ${b(q.status)}`);
    if (q.originPlaceId) where.push(`t.origin_place_id = ${b(q.originPlaceId)}`);
    if (q.destinationPlaceId) where.push(`t.destination_place_id = ${b(q.destinationPlaceId)}`);
    if (q.serviceTypeId) where.push(`t.service_type_id = ${b(q.serviceTypeId)}`);
    return pageOf(this.ds, { select: this.RT, from: this.RT_FROM, where, vals, orderBy: `o.name ${dirOf(q.sortOrder)}, d.name ${dirOf(q.sortOrder)}`, page: q.page, limit: pageLimit(q.limit, this.maxPage) }, this.rtDto);
  }
  async getRoute(id: string) {
    const r = (await this.ds.query(`SELECT ${this.RT} FROM ${this.RT_FROM} WHERE t.id = $1 AND t.deleted_at IS NULL`, [id]))[0];
    if (!r) throw notFound('Route', 'ROUTE_NOT_FOUND');
    return this.rtDto(r);
  }
  createRoute(p: AuthPrincipal, dto: CreateRouteDto, ctx: ClientContext) {
    if (dto.originPlaceId === dto.destinationPlaceId) throw unprocessable('ROUTE_ENDPOINTS_EQUAL', 'origin and destination must differ');
    return this.write(async (m) => {
      const places = await m.query(`SELECT id, is_active FROM places WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL`, [[dto.originPlaceId, dto.destinationPlaceId]]);
      if (places.length !== 2) throw notFound('Place', 'PLACE_NOT_FOUND');
      if (places.some((x: any) => !x.is_active)) throw unprocessable('PLACE_INACTIVE', 'both places must be active');
      if (dto.serviceTypeId && !(await m.query(`SELECT 1 FROM service_types WHERE id = $1`, [dto.serviceTypeId])).length) throw notFound('Service type', 'SERVICE_TYPE_NOT_FOUND');
      const { f, u } = this.window(dto.effectiveFrom, dto.effectiveUntil);
      const r = (await m.query(
        `INSERT INTO routes (origin_place_id, destination_place_id, service_type_id, distance_km, estimated_duration_minutes, status, effective_from, effective_until)
         VALUES ($1,$2,$3,$4,$5,'draft',$6,$7) RETURNING id`, [dto.originPlaceId, dto.destinationPlaceId, dto.serviceTypeId ?? null, dto.distanceKm.toFixed(2), dto.durationMinutes, f, u]))[0];
      await this.rec(m, p, ctx, 'route.created', 'route', r.id, undefined, { status: 'draft' });
      return this.rtDto((await m.query(`SELECT ${this.RT} FROM ${this.RT_FROM} WHERE t.id = $1`, [r.id]))[0]);
    });
  }
  updateRoute(p: AuthPrincipal, id: string, dto: UpdateRouteDto, ctx: ClientContext) {
    return this.write(async (m) => {
      const cur = (await m.query(`SELECT status, effective_from, effective_until FROM routes WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id]))[0];
      if (!cur) throw notFound('Route', 'ROUTE_NOT_FOUND');
      if (cur.status === 'active' && (dto.distanceKm !== undefined || dto.durationMinutes !== undefined))
        throw new ConflictException({ message: 'ROUTE_ACTIVE: deactivate the route before changing its distance or duration', code: 'ROUTE_ACTIVE' });
      const sets: string[] = []; const vals: unknown[] = [id]; const fields: string[] = [];
      const set = (col: string, v: unknown, name: string) => { vals.push(v); sets.push(`${col} = $${vals.length}`); fields.push(name); };
      if (dto.distanceKm !== undefined) set('distance_km', dto.distanceKm.toFixed(2), 'distanceKm');
      if (dto.durationMinutes !== undefined) set('estimated_duration_minutes', dto.durationMinutes, 'durationMinutes');
      if (dto.effectiveFrom !== undefined || dto.effectiveUntil !== undefined) {
        const { f, u } = this.window(dto.effectiveFrom, dto.effectiveUntil, { from: cur.effective_from, until: cur.effective_until });
        set('effective_from', f, 'effectiveFrom'); set('effective_until', u, 'effectiveUntil');
      }
      if (!sets.length) throw badRequest('NO_CHANGES', 'no editable field was supplied');
      await m.query(`UPDATE routes SET ${sets.join(', ')} WHERE id = $1`, vals);
      await this.rec(m, p, ctx, 'route.updated', 'route', id, undefined, { fields });
      return this.rtDto((await m.query(`SELECT ${this.RT} FROM ${this.RT_FROM} WHERE t.id = $1`, [id]))[0]);
    });
  }
  setRouteStatus(p: AuthPrincipal, id: string, to: 'active' | 'inactive', reason: string | undefined, ctx: ClientContext) {
    return this.write(async (m) => {
      const cur = (await m.query(`SELECT status, origin_place_id, destination_place_id FROM routes WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id]))[0];
      if (!cur) throw notFound('Route', 'ROUTE_NOT_FOUND');
      if (cur.status === to || (to === 'inactive' && cur.status === 'draft')) throw new ConflictException({ message: `INVALID_STATUS_TRANSITION: cannot move a ${cur.status} route to ${to}`, code: 'INVALID_STATUS_TRANSITION' });
      if (to === 'active') {
        const n = (await m.query(`SELECT count(*)::int AS n FROM places WHERE id = ANY($1::uuid[]) AND is_active AND deleted_at IS NULL`, [[cur.origin_place_id, cur.destination_place_id]]))[0].n;
        if (n !== 2) throw unprocessable('PLACE_INACTIVE', 'both places must be active');
      }
      await m.query(`UPDATE routes SET status = $2 WHERE id = $1`, [id, to]);
      await this.rec(m, p, ctx, `route.${to === 'active' ? 'activated' : 'deactivated'}`, 'route', id, { status: cur.status }, { status: to }, reason);
      await this.audit.publish(m, 'commercial.route.status_changed', 'route', id, { status: to });
      return this.rtDto((await m.query(`SELECT ${this.RT} FROM ${this.RT_FROM} WHERE t.id = $1`, [id]))[0]);
    });
  }

  /* ============================================================ travel packages */
  private PK = `t.id, t.code, t.name, t.service_type_id, t.service_area_id, t.vehicle_category_id, t.included_hours, t.included_km, t.included_days, t.description, t.display_order, t.status, t.effective_from, t.effective_until`;
  private pkDto = (r: any) => ({
    id: r.id, code: r.code, name: r.name, serviceTypeId: r.service_type_id, serviceAreaId: r.service_area_id ?? null, vehicleCategoryId: r.vehicle_category_id ?? null,
    includedHours: r.included_hours ?? null, includedKm: r.included_km ?? null, includedDays: r.included_days ?? null, description: r.description ?? null,
    displayOrder: Number(r.display_order), status: r.status, effectiveFrom: iso(r.effective_from)!, effectiveUntil: iso(r.effective_until),
  });
  listPackages(q: PackageQuery) {
    const vals: unknown[] = []; const b = binder(vals); const where = ['t.deleted_at IS NULL'];
    if (q.q) where.push(`(t.name ILIKE ${b(`%${like(q.q)}%`)} OR t.code ILIKE $${vals.length})`);
    if (q.status) where.push(`t.status = ${b(q.status)}`);
    if (q.serviceTypeId) where.push(`t.service_type_id = ${b(q.serviceTypeId)}`);
    if (q.serviceAreaId) where.push(`t.service_area_id = ${b(q.serviceAreaId)}`);
    if (q.vehicleCategoryId) where.push(`t.vehicle_category_id = ${b(q.vehicleCategoryId)}`);
    return pageOf(this.ds, { select: this.PK, from: 'travel_packages t', where, vals, orderBy: `t.display_order ${dirOf(q.sortOrder)}, t.name ASC`, page: q.page, limit: pageLimit(q.limit, this.maxPage) }, this.pkDto);
  }
  async getPackage(id: string) {
    const r = (await this.ds.query(`SELECT ${this.PK} FROM travel_packages t WHERE t.id = $1 AND t.deleted_at IS NULL`, [id]))[0];
    if (!r) throw notFound('Travel package', 'PACKAGE_NOT_FOUND');
    return this.pkDto(r);
  }
  createPackage(p: AuthPrincipal, dto: CreatePackageDto, ctx: ClientContext) {
    return this.write(async (m) => {
      const st = (await m.query(`SELECT billing_basis FROM service_types WHERE id = $1`, [dto.serviceTypeId]))[0];
      if (!st) throw notFound('Service type', 'SERVICE_TYPE_NOT_FOUND');
      if (!['hourly', 'package'].includes(st.billing_basis)) throw unprocessable('PACKAGE_SERVICE_TYPE_MISMATCH', 'packages belong to hourly or package-billed service types');
      if (dto.serviceAreaId && !(await m.query(`SELECT 1 FROM service_areas WHERE id = $1 AND deleted_at IS NULL`, [dto.serviceAreaId])).length) throw notFound('Service area', 'SERVICE_AREA_NOT_FOUND');
      if (dto.vehicleCategoryId && !(await m.query(`SELECT 1 FROM vehicle_categories WHERE id = $1 AND deleted_at IS NULL`, [dto.vehicleCategoryId])).length) throw notFound('Vehicle category', 'CATEGORY_NOT_FOUND');
      const { f, u } = this.window(dto.effectiveFrom, dto.effectiveUntil);
      const r = (await m.query(
        `INSERT INTO travel_packages (code, name, service_type_id, service_area_id, vehicle_category_id, included_hours, included_km, included_days, description, display_order, status, effective_from, effective_until)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'draft',$11,$12) RETURNING id`,
        [dto.code, dto.name, dto.serviceTypeId, dto.serviceAreaId ?? null, dto.vehicleCategoryId ?? null, dto.includedHours ?? null, dto.includedKm ?? null, dto.includedDays ?? null, dto.description ?? null, dto.displayOrder ?? 0, f, u]))[0];
      await this.rec(m, p, ctx, 'package.created', 'travel_package', r.id, undefined, { status: 'draft' });
      return this.pkDto((await m.query(`SELECT ${this.PK} FROM travel_packages t WHERE t.id = $1`, [r.id]))[0]);
    });
  }
  updatePackage(p: AuthPrincipal, id: string, dto: UpdatePackageDto, ctx: ClientContext) {
    return this.write(async (m) => {
      const cur = (await m.query(`SELECT status, effective_from, effective_until FROM travel_packages WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id]))[0];
      if (!cur) throw notFound('Travel package', 'PACKAGE_NOT_FOUND');
      const content = dto.includedHours !== undefined || dto.includedKm !== undefined || dto.includedDays !== undefined;
      if (cur.status === 'active' && content) throw new ConflictException({ message: 'PACKAGE_ACTIVE: deactivate the package before changing its inclusions', code: 'PACKAGE_ACTIVE' });
      const sets: string[] = []; const vals: unknown[] = [id]; const fields: string[] = [];
      const set = (col: string, v: unknown, name: string) => { vals.push(v); sets.push(`${col} = $${vals.length}`); fields.push(name); };
      for (const [k, c] of [['name', 'name'], ['includedHours', 'included_hours'], ['includedKm', 'included_km'], ['includedDays', 'included_days'], ['description', 'description'], ['displayOrder', 'display_order']] as const)
        if ((dto as any)[k] !== undefined) set(c, (dto as any)[k], k);
      if (dto.effectiveFrom !== undefined || dto.effectiveUntil !== undefined) {
        const { f, u } = this.window(dto.effectiveFrom, dto.effectiveUntil, { from: cur.effective_from, until: cur.effective_until });
        set('effective_from', f, 'effectiveFrom'); set('effective_until', u, 'effectiveUntil');
      }
      if (!sets.length) throw badRequest('NO_CHANGES', 'no editable field was supplied');
      await m.query(`UPDATE travel_packages SET ${sets.join(', ')} WHERE id = $1`, vals);
      await this.rec(m, p, ctx, 'package.updated', 'travel_package', id, undefined, { fields });
      return this.pkDto((await m.query(`SELECT ${this.PK} FROM travel_packages t WHERE t.id = $1`, [id]))[0]);
    });
  }
  setPackageStatus(p: AuthPrincipal, id: string, to: 'active' | 'inactive', reason: string | undefined, ctx: ClientContext) {
    return this.write(async (m) => {
      const cur = (await m.query(`SELECT status, included_hours, included_km, included_days FROM travel_packages WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id]))[0];
      if (!cur) throw notFound('Travel package', 'PACKAGE_NOT_FOUND');
      if (cur.status === to || (to === 'inactive' && cur.status === 'draft')) throw new ConflictException({ message: `INVALID_STATUS_TRANSITION: cannot move a ${cur.status} package to ${to}`, code: 'INVALID_STATUS_TRANSITION' });
      if (to === 'active' && cur.included_hours === null && cur.included_km === null && cur.included_days === null) throw unprocessable('PACKAGE_INCOMPLETE', 'a package needs at least one inclusion (hours, km or days)');
      await m.query(`UPDATE travel_packages SET status = $2 WHERE id = $1`, [id, to]);
      await this.rec(m, p, ctx, `package.${to === 'active' ? 'activated' : 'deactivated'}`, 'travel_package', id, { status: cur.status }, { status: to }, reason);
      await this.audit.publish(m, 'commercial.package.status_changed', 'travel_package', id, { status: to });
      return this.pkDto((await m.query(`SELECT ${this.PK} FROM travel_packages t WHERE t.id = $1`, [id]))[0]);
    });
  }
}
