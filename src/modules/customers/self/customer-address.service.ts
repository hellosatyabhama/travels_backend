import { BadRequestException, ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { returnedRows } from '../../auth/crypto/db-rows';
import { CUSTOMER_LIMITS } from '../customer.constants';
import { CustomerAuditService } from '../customer-audit.service';
import { CustomerContextService } from '../customer-context.service';
import type { AddressDto, CreateAddressDto, UpdateAddressDto } from '../dto/customer.dto';

interface AddressRow {
  id: string; label: string; custom_label: string | null; line1: string; line2: string | null; landmark: string | null; city: string;
  state_name: string | null; postal_code: string | null; country_code: string; latitude: number; longitude: number;
  contact_name: string | null; contact_phone: string | null; is_default: boolean; created_at: Date; updated_at: Date;
}

/** Longitude first, latitude second: PostGIS ST_MakePoint(x = longitude, y = latitude), SRID 4326 (WGS 84). */
const COLS = `id, label, custom_label, line1, line2, landmark, city, state_name, postal_code, country_code,
              ST_Y(location) AS latitude, ST_X(location) AS longitude, contact_name, contact_phone, is_default, created_at, updated_at`;

const toDto = (r: AddressRow): AddressDto => ({
  id: r.id, label: r.label, customLabel: r.custom_label, line1: r.line1, line2: r.line2, landmark: r.landmark, city: r.city,
  stateName: r.state_name, postalCode: r.postal_code, countryCode: r.country_code, latitude: Number(r.latitude), longitude: Number(r.longitude),
  coordinatesVerified: false, contactName: r.contact_name, contactPhone: r.contact_phone, isDefault: r.is_default,
  createdAt: new Date(r.created_at).toISOString(), updatedAt: new Date(r.updated_at).toISOString(),
});

/**
 * Saved addresses. Every mutation first takes the customer's profile row lock, which serialises all address changes for
 * one customer (no two requests can both become the default) without locking anything shared. The partial unique index
 * uq_customer_addresses_one_default_per_customer remains the database backstop.
 * Booking/quote address snapshots are plain text copied at booking time, so editing or deleting a saved address never
 * rewrites history.
 */
@Injectable()
export class CustomerAddressService {
  constructor(private readonly ds: DataSource, private readonly ctxSvc: CustomerContextService, private readonly audit: CustomerAuditService) {}

  async list(p: AuthPrincipal): Promise<AddressDto[]> {
    const id = await this.ctxSvc.customerId(p);
    const rows: AddressRow[] = await this.ds.query(`SELECT ${COLS} FROM customer_addresses WHERE customer_id = $1 AND deleted_at IS NULL ORDER BY is_default DESC, created_at DESC, id`, [id]);
    return rows.map(toDto);
  }

  async get(p: AuthPrincipal, addressId: string): Promise<AddressDto> {
    return toDto(await this.findOwned(this.ds, await this.ctxSvc.customerId(p), addressId));
  }

  /** Ownership is part of the predicate: another customer's address is indistinguishable from a missing one (404). */
  private async findOwned(m: EntityManager | DataSource, customerId: string, addressId: string): Promise<AddressRow> {
    const rows: AddressRow[] = await m.query(`SELECT ${COLS} FROM customer_addresses WHERE id = $1 AND customer_id = $2 AND deleted_at IS NULL`, [addressId, customerId]);
    if (!rows.length) throw new NotFoundException('Address not found');
    return rows[0];
  }

  private assertCoordinates(lat: number, lng: number): void {
    if (lat === 0 && lng === 0) throw new UnprocessableEntityException({ message: 'Coordinates 0,0 are not a valid location', code: 'INVALID_COORDINATES' });
  }

  private assertLabel(label: string, custom: string | null | undefined): void {
    if (label === 'custom' && !custom) throw new UnprocessableEntityException({ message: 'customLabel is required when label is custom', code: 'CUSTOM_LABEL_REQUIRED' });
  }

  async create(p: AuthPrincipal, dto: CreateAddressDto, ctx: ClientContext): Promise<AddressDto> {
    this.assertCoordinates(dto.latitude, dto.longitude);
    this.assertLabel(dto.label, dto.customLabel);
    if (dto.label !== 'custom' && dto.customLabel) throw new UnprocessableEntityException({ message: 'customLabel is only allowed when label is custom', code: 'CUSTOM_LABEL_NOT_ALLOWED' });
    const created = await this.ds.transaction(async (m) => {
      const customerId = await this.ctxSvc.customerId(p, m, { lock: true });
      const live: { id: string; line1: string; city: string; postal_code: string | null; is_default: boolean }[] = await m.query(
        `SELECT id, line1, city, postal_code, is_default FROM customer_addresses WHERE customer_id = $1 AND deleted_at IS NULL`, [customerId]);
      if (live.length >= CUSTOMER_LIMITS.maxAddresses) throw new UnprocessableEntityException({ message: `At most ${CUSTOMER_LIMITS.maxAddresses} saved addresses are allowed`, code: 'ADDRESS_LIMIT_REACHED' });
      const norm = (s: string | null) => (s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
      if (live.some((a) => norm(a.line1) === norm(dto.line1) && norm(a.city) === norm(dto.city) && norm(a.postal_code) === norm(dto.postalCode ?? null))) {
        throw new ConflictException({ message: 'This address is already saved', code: 'ADDRESS_DUPLICATE' });
      }
      const makeDefault = live.length === 0 || dto.isDefault === true; // the first address is always the default
      if (makeDefault) await m.query(`UPDATE customer_addresses SET is_default = false WHERE customer_id = $1 AND is_default AND deleted_at IS NULL`, [customerId]);
      const row = (await m.query(
        `INSERT INTO customer_addresses (customer_id, label, custom_label, line1, line2, landmark, city, state_name, postal_code, country_code, location, contact_name, contact_phone, is_default)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, ST_SetSRID(ST_MakePoint($11, $12), 4326), $13,$14,$15) RETURNING id`,
        [customerId, dto.label, dto.customLabel ?? null, dto.line1, dto.line2 ?? null, dto.landmark ?? null, dto.city, dto.stateName ?? null, dto.postalCode ?? null,
          dto.countryCode ?? 'IN', dto.longitude, dto.latitude, dto.contactName ?? null, dto.contactPhone ?? null, makeDefault],
      ))[0];
      await this.audit.record(m, { action: 'customer.address.created', actorUserId: p.userId, actorRoles: ['CUSTOMER'], customerId, entityType: 'customer_address', entityId: row.id, after: { isDefault: makeDefault, label: dto.label }, ctx });
      return { customerId, id: row.id as string };
    });
    return this.get(p, created.id);
  }

  async update(p: AuthPrincipal, addressId: string, dto: UpdateAddressDto, ctx: ClientContext): Promise<AddressDto> {
    if (!Object.values(dto).some((v) => v !== undefined)) throw new BadRequestException('No changes supplied');
    if ((dto.latitude === undefined) !== (dto.longitude === undefined)) throw new UnprocessableEntityException({ message: 'latitude and longitude must be supplied together', code: 'INVALID_COORDINATES' });
    await this.ds.transaction(async (m) => {
      const customerId = await this.ctxSvc.customerId(p, m, { lock: true });
      const cur = await this.findOwned(m, customerId, addressId);
      const label = dto.label ?? cur.label;
      const custom = dto.customLabel !== undefined ? dto.customLabel : cur.custom_label;
      this.assertLabel(label, custom);
      const effectiveCustom = label === 'custom' ? custom : null;
      const set: string[] = []; const vals: unknown[] = [addressId, customerId];
      const add = (col: string, v: unknown) => { vals.push(v); set.push(`${col} = $${vals.length}`); };
      const map: [keyof UpdateAddressDto, string][] = [['line1', 'line1'], ['line2', 'line2'], ['landmark', 'landmark'], ['city', 'city'], ['stateName', 'state_name'], ['postalCode', 'postal_code'], ['countryCode', 'country_code'], ['contactName', 'contact_name'], ['contactPhone', 'contact_phone']];
      const changed: string[] = [];
      for (const [k, col] of map) if (dto[k] !== undefined) { add(col, dto[k]); changed.push(k); }
      if (dto.label !== undefined || dto.customLabel !== undefined) { add('label', label); add('custom_label', effectiveCustom); changed.push('label'); }
      if (dto.latitude !== undefined && dto.longitude !== undefined) {
        this.assertCoordinates(dto.latitude, dto.longitude);
        vals.push(dto.longitude, dto.latitude);
        set.push(`location = ST_SetSRID(ST_MakePoint($${vals.length - 1}, $${vals.length}), 4326)`);
        changed.push('location');
      }
      if (!set.length) return;
      await m.query(`UPDATE customer_addresses SET ${set.join(', ')} WHERE id = $1 AND customer_id = $2 AND deleted_at IS NULL`, vals);
      await this.audit.record(m, { action: 'customer.address.updated', actorUserId: p.userId, actorRoles: ['CUSTOMER'], customerId, entityType: 'customer_address', entityId: addressId, after: { changedFields: changed.join(',') }, ctx });
    });
    return this.get(p, addressId);
  }

  /** Soft delete. Deleting the default promotes the most recently created remaining address (none left = no default). */
  async remove(p: AuthPrincipal, addressId: string, ctx: ClientContext): Promise<{ promotedAddressId: string | null }> {
    return this.ds.transaction(async (m) => {
      const customerId = await this.ctxSvc.customerId(p, m, { lock: true });
      const cur = await this.findOwned(m, customerId, addressId);
      await m.query(`UPDATE customer_addresses SET is_default = false, deleted_at = now() WHERE id = $1 AND customer_id = $2`, [addressId, customerId]);
      let promoted: string | null = null;
      if (cur.is_default) {
        const next = returnedRows<{ id: string }>(await m.query(
          `UPDATE customer_addresses SET is_default = true
            WHERE id = (SELECT id FROM customer_addresses WHERE customer_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC, id LIMIT 1)
            RETURNING id`, [customerId]));
        promoted = next[0]?.id ?? null;
      }
      await this.audit.record(m, { action: 'customer.address.removed', actorUserId: p.userId, actorRoles: ['CUSTOMER'], customerId, entityType: 'customer_address', entityId: addressId, after: { wasDefault: cur.is_default, promoted: promoted !== null }, ctx });
      return { promotedAddressId: promoted };
    });
  }

  async setDefault(p: AuthPrincipal, addressId: string, ctx: ClientContext): Promise<AddressDto> {
    await this.ds.transaction(async (m) => {
      const customerId = await this.ctxSvc.customerId(p, m, { lock: true });
      const cur = await this.findOwned(m, customerId, addressId);
      if (cur.is_default) return; // idempotent
      await m.query(`UPDATE customer_addresses SET is_default = false WHERE customer_id = $1 AND is_default AND deleted_at IS NULL`, [customerId]);
      await m.query(`UPDATE customer_addresses SET is_default = true WHERE id = $1 AND customer_id = $2`, [addressId, customerId]);
      await this.audit.record(m, { action: 'customer.address.default_changed', actorUserId: p.userId, actorRoles: ['CUSTOMER'], customerId, entityType: 'customer_address', entityId: addressId, ctx });
    });
    return this.get(p, addressId);
  }
}
