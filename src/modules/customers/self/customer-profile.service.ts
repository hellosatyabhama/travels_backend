import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { CustomerAuditService } from '../customer-audit.service';
import { CustomerContextService, CustomerRow } from '../customer-context.service';
import type { CustomerProfileDto, PreferencesDto, PrivacyDto, UpdatePreferencesDto, UpdatePrivacyDto, UpdateProfileDto } from '../dto/customer.dto';
import { UnprocessableEntityException } from '@nestjs/common';

const iso = (d: Date | string | null): string => (d ? new Date(d).toISOString() : '');

export function toProfileDto(r: CustomerRow): CustomerProfileDto {
  return {
    customerId: r.customer_id,
    userId: r.user_id,
    displayName: r.display_name,
    email: r.email,
    emailVerified: !!r.email_verified_at,
    mobile: r.mobile_e164,
    mobileVerified: !!r.mobile_verified_at,
    accountStatus: r.user_status,
    profileStatus: r.profile_status,
    dateOfBirth: r.date_of_birth,
    alternateContactName: r.alternate_contact_name,
    alternateContactPhone: r.alternate_contact_phone,
    timezone: r.timezone,
    profilePicture: r.profile_photo_file_id && r.photo_mime
      ? { available: true, contentType: r.photo_mime, sizeBytes: Number(r.photo_size), updatedAt: iso(r.photo_at), downloadPath: '/v1/me/profile-picture' }
      : { available: false },
    language: r.pref_language ?? r.preferred_language,
    defaultTripType: r.default_trip_type,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

const TRANSACTIONAL_NOTE = 'Transactional and security messages (receipts, booking updates, sign-in alerts) are not affected by these settings.';

/** Customer-owned profile data. Credentials, contact identifiers and roles stay with the auth/users modules. */
@Injectable()
export class CustomerProfileService {
  constructor(private readonly ds: DataSource, private readonly ctxSvc: CustomerContextService, private readonly audit: CustomerAuditService) {}

  async get(p: AuthPrincipal): Promise<CustomerProfileDto> {
    return toProfileDto(await this.ctxSvc.load(p));
  }

  /**
   * Field allowlist: displayName/timezone live on users, the rest on customer_profiles. Anything else is rejected by the
   * DTO (whitelist + forbidNonWhitelisted). Email/mobile are intentionally NOT editable here: ownership changes must go
   * through verification, and a profile update can never mark a contact verified.
   */
  async update(p: AuthPrincipal, dto: UpdateProfileDto, ctx: ClientContext): Promise<CustomerProfileDto> {
    const provided = (Object.keys(dto) as (keyof UpdateProfileDto)[]).filter((k) => dto[k] !== undefined);
    if (!provided.length) throw new BadRequestException('No changes supplied');
    await this.ds.transaction(async (m) => {
      const customerId = await this.ctxSvc.customerId(p, m, { lock: true });
      const cur = (await m.query(
        `SELECT u.display_name, u.timezone, cp.date_of_birth::text AS dob, cp.alternate_contact_name, cp.alternate_contact_phone
           FROM customer_profiles cp JOIN users u ON u.id = cp.user_id WHERE cp.id = $1`, [customerId]))[0];
      const changed: string[] = [];
      const userSet: string[] = []; const userVals: unknown[] = [p.userId];
      const profSet: string[] = []; const profVals: unknown[] = [customerId];
      const add = (set: string[], vals: unknown[], col: string, v: unknown) => { vals.push(v); set.push(`${col} = $${vals.length}`); };
      if (dto.displayName !== undefined && dto.displayName !== cur.display_name) { add(userSet, userVals, 'display_name', dto.displayName); changed.push('displayName'); }
      if (dto.timezone !== undefined && dto.timezone !== cur.timezone) { add(userSet, userVals, 'timezone', dto.timezone); changed.push('timezone'); }
      if (dto.dateOfBirth !== undefined && dto.dateOfBirth !== cur.dob) { add(profSet, profVals, 'date_of_birth', dto.dateOfBirth); changed.push('dateOfBirth'); }
      if (dto.alternateContactName !== undefined && dto.alternateContactName !== cur.alternate_contact_name) { add(profSet, profVals, 'alternate_contact_name', dto.alternateContactName); changed.push('alternateContactName'); }
      if (dto.alternateContactPhone !== undefined && dto.alternateContactPhone !== cur.alternate_contact_phone) { add(profSet, profVals, 'alternate_contact_phone', dto.alternateContactPhone); changed.push('alternateContactPhone'); }
      if (!changed.length) return;
      if (userSet.length) await m.query(`UPDATE users SET ${userSet.join(', ')} WHERE id = $1`, userVals);
      if (profSet.length) await m.query(`UPDATE customer_profiles SET ${profSet.join(', ')} WHERE id = $1`, profVals);
      else await m.query(`UPDATE customer_profiles SET updated_at = now() WHERE id = $1`, [customerId]);
      await this.audit.record(m, { action: 'customer.profile.updated', actorUserId: p.userId, actorRoles: ['CUSTOMER'], customerId, after: { changedFields: changed.join(',') }, ctx });
    });
    return this.get(p);
  }

  // ───────── preferences ─────────
  async getPreferences(p: AuthPrincipal): Promise<PreferencesDto> {
    const r = await this.ctxSvc.load(p);
    return { language: r.pref_language ?? r.preferred_language, defaultTripType: r.default_trip_type };
  }

  /** Only supported, validated preferences. Language is also mirrored to users.preferred_language (used by messaging). */
  async updatePreferences(p: AuthPrincipal, dto: UpdatePreferencesDto, ctx: ClientContext): Promise<PreferencesDto> {
    if (dto.language === undefined && dto.defaultTripType === undefined) throw new BadRequestException('No changes supplied');
    await this.ds.transaction(async (m) => {
      const customerId = await this.ctxSvc.customerId(p, m, { lock: true });
      await m.query(`INSERT INTO customer_preferences (customer_id) VALUES ($1) ON CONFLICT (customer_id) DO NOTHING`, [customerId]);
      if (dto.language !== undefined) {
        await m.query(`UPDATE customer_preferences SET language = $2 WHERE customer_id = $1`, [customerId, dto.language]);
        await m.query(`UPDATE users SET preferred_language = $2 WHERE id = $1`, [p.userId, dto.language]);
      }
      if (dto.defaultTripType !== undefined) await m.query(`UPDATE customer_preferences SET default_trip_type = $2 WHERE customer_id = $1`, [customerId, dto.defaultTripType]);
      const changed = [dto.language !== undefined && 'language', dto.defaultTripType !== undefined && 'defaultTripType'].filter(Boolean).join(',');
      await this.audit.record(m, { action: 'customer.preferences.updated', actorUserId: p.userId, actorRoles: ['CUSTOMER'], customerId, after: { changedFields: changed }, ctx });
    });
    return this.getPreferences(p);
  }

  // ───────── privacy ─────────
  async getPrivacy(p: AuthPrincipal): Promise<PrivacyDto> {
    const r = await this.ctxSvc.load(p);
    return { marketingOptIn: r.marketing_opt_in, analyticsOptIn: !!r.analytics_opt_in, locationSharingOptIn: !!r.location_sharing_opt_in, transactionalMessagesNote: TRANSACTIONAL_NOTE };
  }

  /**
   * Opting OUT is a direct, immediate control. Opting IN to marketing needs an explicit, versioned consent record
   * (POST /me/consents) so consent can never be fabricated by a flag flip. Security messages are never gated by these flags.
   */
  async updatePrivacy(p: AuthPrincipal, dto: UpdatePrivacyDto, ctx: ClientContext): Promise<PrivacyDto> {
    if (dto.marketingOptIn === undefined && dto.analyticsOptIn === undefined && dto.locationSharingOptIn === undefined) throw new BadRequestException('No changes supplied');
    if (dto.marketingOptIn === true) {
      throw new UnprocessableEntityException({ message: 'Marketing opt-in requires granting the marketing consent document (POST /me/consents)', code: 'MARKETING_CONSENT_REQUIRED' });
    }
    await this.ds.transaction(async (m) => {
      const customerId = await this.ctxSvc.customerId(p, m, { lock: true });
      const changed: string[] = [];
      if (dto.marketingOptIn === false) {
        const cur = (await m.query(`SELECT marketing_opt_in FROM customer_profiles WHERE id = $1`, [customerId]))[0];
        if (cur.marketing_opt_in) {
          await m.query(`UPDATE customer_profiles SET marketing_opt_in = false WHERE id = $1`, [customerId]);
          // Preserve the history: a withdrawal is a new append-only record against the latest granted marketing document.
          await m.query(
            `INSERT INTO consent_records (user_id, legal_document_id, action, source, ip_address, user_agent, occurred_at)
             SELECT $1, legal_document_id, 'withdrawn', 'app', $2, $3, clock_timestamp() FROM (
               SELECT DISTINCT ON (cr.legal_document_id) cr.legal_document_id, cr.action
                 FROM consent_records cr JOIN legal_documents d ON d.id = cr.legal_document_id
                WHERE cr.user_id = $1 AND d.doc_type = 'marketing_consent'
                ORDER BY cr.legal_document_id, cr.occurred_at DESC, cr.id DESC) latest WHERE latest.action = 'granted'`,
            [p.userId, ctx.ip && /^[0-9a-fA-F:.]+$/.test(ctx.ip) ? ctx.ip : null, ctx.userAgent ? ctx.userAgent.slice(0, 300) : null],
          );
          changed.push('marketingOptIn');
        }
      }
      if (dto.analyticsOptIn !== undefined || dto.locationSharingOptIn !== undefined) {
        await m.query(`INSERT INTO customer_preferences (customer_id) VALUES ($1) ON CONFLICT (customer_id) DO NOTHING`, [customerId]);
        if (dto.analyticsOptIn !== undefined) { await m.query(`UPDATE customer_preferences SET analytics_opt_in = $2 WHERE customer_id = $1`, [customerId, dto.analyticsOptIn]); changed.push('analyticsOptIn'); }
        if (dto.locationSharingOptIn !== undefined) { await m.query(`UPDATE customer_preferences SET location_sharing_opt_in = $2 WHERE customer_id = $1`, [customerId, dto.locationSharingOptIn]); changed.push('locationSharingOptIn'); }
      }
      if (changed.length) await this.audit.record(m, { action: 'customer.privacy.updated', actorUserId: p.userId, actorRoles: ['CUSTOMER'], customerId, after: { changedFields: changed.join(',') }, ctx });
    });
    return this.getPrivacy(p);
  }
}
