import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthPrincipal } from '../auth/auth.types';

export interface CustomerRow {
  customer_id: string;
  user_id: string;
  profile_status: 'active' | 'restricted' | 'closed';
  marketing_opt_in: boolean;
  alternate_contact_name: string | null;
  alternate_contact_phone: string | null;
  date_of_birth: string | null;
  profile_photo_file_id: string | null;
  created_at: Date;
  updated_at: Date;
  display_name: string | null;
  email: string | null;
  email_verified_at: Date | null;
  mobile_e164: string | null;
  mobile_verified_at: Date | null;
  user_status: string;
  timezone: string;
  preferred_language: string;
  pref_language: string | null;
  default_trip_type: string | null;
  analytics_opt_in: boolean | null;
  location_sharing_opt_in: boolean | null;
  photo_mime: string | null;
  photo_size: string | null;
  photo_at: Date | null;
}

/**
 * Resolves the customer for the AUTHENTICATED principal. Self-service code never accepts a customer id from the
 * client: the id always comes from here, which is what prevents cross-customer access (IDOR) by construction.
 */
@Injectable()
export class CustomerContextService {
  private readonly logger = new Logger(CustomerContextService.name);
  constructor(private readonly ds: DataSource) {}

  private notCustomer(): never {
    throw new ForbiddenException({ message: 'A customer profile is required for this operation', code: 'CUSTOMER_PROFILE_REQUIRED' });
  }

  /** The caller's customer id. Optionally takes the profile row lock (the per-customer mutex used by every mutation). */
  async customerId(p: AuthPrincipal, m: EntityManager | DataSource = this.ds, opts: { lock?: boolean } = {}): Promise<string> {
    if (p.accountType !== 'customer') this.notCustomer();
    const sql = `SELECT id FROM customer_profiles WHERE user_id = $1 AND deleted_at IS NULL${opts.lock ? ' FOR UPDATE' : ''}`;
    let rows = await m.query(sql, [p.userId]);
    if (!rows.length) rows = await this.repair(p, m, sql);
    return rows[0].id as string;
  }

  /**
   * A customer account without a profile is an inconsistency (registration creates both atomically). The unique
   * user_id index makes this idempotent and duplicate-free; the repair is logged without personal data.
   */
  private async repair(p: AuthPrincipal, m: EntityManager | DataSource, sql: string): Promise<{ id: string }[]> {
    const inserted = await m.query(`INSERT INTO customer_profiles (user_id) SELECT id FROM users WHERE id = $1 AND account_type = 'customer' AND deleted_at IS NULL ON CONFLICT (user_id) DO NOTHING RETURNING id`, [p.userId]);
    const rows = await m.query(sql, [p.userId]);
    if (!rows.length) this.notCustomer();
    if (inserted.length) this.logger.warn(`customer profile repaired user=${p.userId}`);
    return rows;
  }

  /** One round trip for everything the profile views need. */
  async load(p: AuthPrincipal, m: EntityManager | DataSource = this.ds): Promise<CustomerRow> {
    const id = await this.customerId(p, m);
    const rows: CustomerRow[] = await m.query(
      `SELECT cp.id AS customer_id, cp.user_id, cp.profile_status, cp.marketing_opt_in, cp.alternate_contact_name, cp.alternate_contact_phone,
              to_char(cp.date_of_birth, 'YYYY-MM-DD') AS date_of_birth, cp.profile_photo_file_id, cp.created_at, cp.updated_at,
              u.display_name, u.email, u.email_verified_at, u.mobile_e164, u.mobile_verified_at, u.status AS user_status, u.timezone, u.preferred_language,
              pr.language AS pref_language, pr.default_trip_type, pr.analytics_opt_in, pr.location_sharing_opt_in,
              sf.mime_type AS photo_mime, sf.size_bytes AS photo_size, sf.created_at AS photo_at
         FROM customer_profiles cp
         JOIN users u ON u.id = cp.user_id
         LEFT JOIN customer_preferences pr ON pr.customer_id = cp.id
         LEFT JOIN stored_files sf ON sf.id = cp.profile_photo_file_id AND sf.deleted_at IS NULL
        WHERE cp.id = $1`,
      [id],
    );
    if (!rows.length) this.notCustomer();
    return rows[0];
  }
}
