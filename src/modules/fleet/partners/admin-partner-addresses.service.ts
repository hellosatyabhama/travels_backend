import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { returnedRows } from '../../auth/crypto/db-rows';
import { FleetAuditService } from '../fleet-audit.service';
import { mapFleetDbError } from '../fleet-db-errors';
import type { CreatePartnerAddressDto, PartnerAddressDto, PartnerAddressListDto, UpdatePartnerAddressDto } from '../dto/partner-address.dto';

/** Longitude first, latitude second: PostGIS ST_MakePoint(x = longitude, y = latitude), SRID 4326 (WGS 84). */
const COLS = `id, partner_id, address_type, line1, line2, city, state_name, postal_code, country_code, ST_Y(location) AS latitude, ST_X(location) AS longitude,
              is_primary, created_at, updated_at`;
const FIELD: Record<Exclude<keyof UpdatePartnerAddressDto, 'latitude' | 'longitude'>, string> = {
  line1: 'line1', line2: 'line2', city: 'city', stateName: 'state_name', postalCode: 'postal_code', countryCode: 'country_code', isPrimary: 'is_primary',
};
const iso = (d: Date | string) => new Date(d).toISOString();
const PARTNER_404 = () => new NotFoundException({ message: 'Fleet partner not found', code: 'PARTNER_NOT_FOUND' });
const ADDRESS_404 = () => new NotFoundException({ message: 'Partner address not found', code: 'PARTNER_ADDRESS_NOT_FOUND' });

/**
 * Administration of a partner's registered / operating / billing addresses (platform staff only; no partner self-service).
 *
 *  - ownership: every address is looked up BY partner id AND address id, so an address id of another partner answers 404
 *  - the partner row is locked (`FOR UPDATE`) for every write, so concurrent primary changes serialise; the partial unique index
 *    `uq_fleet_partner_addresses_one_primary_per_type` stays as the backstop (409 on a race that escapes)
 *  - a rejected partner accepts no new data (409 PARTNER_REJECTED); pending, approved and suspended partners may be maintained
 *  - addresses are soft-deleted (history and audit are kept); removing the primary leaves its type without a primary (nothing is
 *    promoted silently)
 *  - audit values hold field names only; address text, postal codes and coordinates never enter audit rows or events
 */
@Injectable()
export class AdminPartnerAddressesService {
  constructor(private readonly ds: DataSource, private readonly audit: FleetAuditService) {}

  async list(partnerId: string): Promise<PartnerAddressListDto> {
    await this.requirePartner(this.ds.manager, partnerId, false);
    const rows = await this.ds.query(
      `SELECT ${COLS} FROM fleet_partner_addresses WHERE partner_id = $1 AND deleted_at IS NULL ORDER BY address_type, is_primary DESC, created_at, id`, [partnerId]);
    return { items: rows.map((r: any) => this.view(r)) };
  }

  async create(actor: AuthPrincipal, partnerId: string, dto: CreatePartnerAddressDto, ctx: ClientContext): Promise<PartnerAddressDto> {
    this.requireCoordinatePair(dto.latitude, dto.longitude);
    try {
      return await this.ds.transaction(async (m) => {
        await this.requirePartner(m, partnerId, true);
        if (dto.isPrimary) await this.demotePrimary(m, partnerId, dto.addressType, null);
        const r = (await m.query(
          `INSERT INTO fleet_partner_addresses (partner_id, address_type, line1, line2, city, state_name, postal_code, country_code, location, is_primary)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8, CASE WHEN $9::float8 IS NULL THEN NULL ELSE ST_SetSRID(ST_MakePoint($10::float8, $9::float8), 4326) END, $11) RETURNING ${COLS}`,
          [partnerId, dto.addressType, dto.line1, dto.line2 ?? null, dto.city, dto.stateName ?? null, dto.postalCode ?? null, dto.countryCode ?? 'IN',
            dto.latitude ?? null, dto.longitude ?? null, dto.isPrimary ?? false],
        ))[0];
        await this.audit.record(m, { action: 'fleet.partner_address.created', actorUserId: actor.userId, entityType: 'fleet_partner_address', entityId: r.id, ctx,
          after: { addressType: r.address_type, isPrimary: r.is_primary, hasCoordinates: r.latitude !== null } });
        await this.audit.publish(m, 'fleet.partner.address_changed', 'fleet_partner', partnerId, { partnerId, addressId: r.id, change: 'created', addressType: r.address_type, isPrimary: r.is_primary });
        return this.view(r);
      });
    } catch (e) { return mapFleetDbError(e); }
  }

  async update(actor: AuthPrincipal, partnerId: string, addressId: string, dto: UpdatePartnerAddressDto, ctx: ClientContext): Promise<PartnerAddressDto> {
    const keys = (Object.keys(FIELD) as (keyof typeof FIELD)[]).filter((k) => dto[k] !== undefined);
    const wantsCoordinates = dto.latitude !== undefined || dto.longitude !== undefined;
    if (!keys.length && !wantsCoordinates) throw new BadRequestException({ message: 'No editable field was supplied', code: 'NO_CHANGES' });
    if (wantsCoordinates) this.requireCoordinatePair(dto.latitude, dto.longitude);
    try {
      return await this.ds.transaction(async (m) => {
        await this.requirePartner(m, partnerId, true);
        const cur = (await m.query(`SELECT ${COLS} FROM fleet_partner_addresses WHERE id = $1 AND partner_id = $2 AND deleted_at IS NULL FOR UPDATE`, [addressId, partnerId]))[0];
        if (!cur) throw ADDRESS_404();
        const was: Record<string, unknown> = { line1: cur.line1, line2: cur.line2, city: cur.city, state_name: cur.state_name, postal_code: cur.postal_code, country_code: cur.country_code, is_primary: cur.is_primary };
        const changed = keys.filter((k) => (dto[k] ?? null) !== (was[FIELD[k]] ?? null));
        const coordsChanged = wantsCoordinates && ((dto.latitude ?? null) !== (cur.latitude ?? null) || (dto.longitude ?? null) !== (cur.longitude ?? null));
        if (!changed.length && !coordsChanged) return this.view(cur); // idempotent no-op, no audit noise
        if (dto.isPrimary === true && !cur.is_primary) await this.demotePrimary(m, partnerId, cur.address_type, addressId);
        const sets = changed.map((k, i) => `${FIELD[k]} = $${i + 3}`);
        const vals: unknown[] = changed.map((k) => dto[k] ?? null);
        if (coordsChanged) {
          vals.push(dto.latitude ?? null, dto.longitude ?? null);
          sets.push(`location = CASE WHEN $${vals.length + 1}::float8 IS NULL THEN NULL ELSE ST_SetSRID(ST_MakePoint($${vals.length + 2}::float8, $${vals.length + 1}::float8), 4326) END`);
        }
        const r = returnedRows<any>(await m.query(`UPDATE fleet_partner_addresses SET ${sets.join(', ')} WHERE id = $1 AND partner_id = $2 RETURNING ${COLS}`, [addressId, partnerId, ...vals]))[0];
        const fields = [...changed, ...(coordsChanged ? ['coordinates'] : [])];
        await this.audit.record(m, { action: 'fleet.partner_address.updated', actorUserId: actor.userId, entityType: 'fleet_partner_address', entityId: addressId, ctx, after: { fields: fields.join(',') } });
        await this.audit.publish(m, 'fleet.partner.address_changed', 'fleet_partner', partnerId, { partnerId, addressId, change: 'updated', fields, addressType: r.address_type, isPrimary: r.is_primary });
        return this.view(r);
      });
    } catch (e) { return mapFleetDbError(e); }
  }

  /** Soft delete. History stays; the primary slot of the type becomes free. */
  async remove(actor: AuthPrincipal, partnerId: string, addressId: string, ctx: ClientContext): Promise<void> {
    await this.ds.transaction(async (m) => {
      await this.requirePartner(m, partnerId, true);
      const r = returnedRows<any>(await m.query(
        `UPDATE fleet_partner_addresses SET deleted_at = now(), is_primary = false WHERE id = $1 AND partner_id = $2 AND deleted_at IS NULL RETURNING id, address_type, is_primary`, [addressId, partnerId]));
      if (!r.length) throw ADDRESS_404();
      await this.audit.record(m, { action: 'fleet.partner_address.removed', actorUserId: actor.userId, entityType: 'fleet_partner_address', entityId: addressId, ctx, after: { addressType: r[0].address_type } });
      await this.audit.publish(m, 'fleet.partner.address_changed', 'fleet_partner', partnerId, { partnerId, addressId, change: 'removed', addressType: r[0].address_type });
    });
  }

  // ───────── helpers ─────────
  /** Loads (and for writes locks) the partner; a rejected partner accepts no writes. */
  private async requirePartner(m: EntityManager, partnerId: string, forWrite: boolean): Promise<void> {
    const p = (await m.query(`SELECT approval_status FROM fleet_partners WHERE id = $1 AND deleted_at IS NULL ${forWrite ? 'FOR UPDATE' : ''}`, [partnerId]))[0];
    if (!p) throw PARTNER_404();
    if (forWrite && p.approval_status === 'rejected') throw new ConflictException({ message: 'A rejected partner accepts no changes', code: 'PARTNER_REJECTED' });
  }

  private requireCoordinatePair(lat: number | null | undefined, lng: number | null | undefined): void {
    if ((lat === undefined || lat === null) !== (lng === undefined || lng === null)) {
      throw new BadRequestException({ message: 'latitude and longitude must be provided together', code: 'INVALID_COORDINATES' });
    }
  }

  private async demotePrimary(m: EntityManager, partnerId: string, type: string, exceptId: string | null): Promise<void> {
    await m.query(`UPDATE fleet_partner_addresses SET is_primary = false WHERE partner_id = $1 AND address_type = $2 AND is_primary AND deleted_at IS NULL AND ($3::uuid IS NULL OR id <> $3)`, [partnerId, type, exceptId]);
  }

  private view(r: any): PartnerAddressDto {
    return {
      id: r.id, partnerId: r.partner_id, addressType: r.address_type, line1: r.line1, line2: r.line2, city: r.city, stateName: r.state_name, postalCode: r.postal_code,
      countryCode: r.country_code, latitude: r.latitude ?? null, longitude: r.longitude ?? null, isPrimary: r.is_primary, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
    };
  }
}
