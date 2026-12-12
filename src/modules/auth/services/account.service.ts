import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

export interface AccountRow {
  id: string;
  account_type: 'customer' | 'driver' | 'staff' | 'fleet_partner';
  status: string;
  display_name: string | null;
  email: string | null;
  email_verified_at: Date | null;
  mobile_e164: string | null;
  mobile_verified_at: Date | null;
  mobile_verification_method: string | null;
  deleted_at: Date | null;
}

export interface UserSummary {
  id: string;
  accountType: string;
  displayName: string | null;
  email: string | null;
  emailVerified: boolean;
  mobile: string | null;
  mobileVerified: boolean;
  roles: string[];
  driver?: { approvalStatus: string; eligibilityStatus: string };
}

const COLS = `u.id, u.account_type, u.status, u.display_name, u.email::text AS email, u.email_verified_at, u.mobile_e164, u.mobile_verified_at, u.mobile_verification_method, u.deleted_at`;

@Injectable()
export class AccountService {
  constructor(private readonly ds: DataSource) {}

  /** Finds the account that owns an ACTIVE login identity for the given normalised subject. */
  async findByLoginIdentity(provider: 'email_password' | 'mobile_password' | 'google', subject: string, m: EntityManager | DataSource = this.ds): Promise<(AccountRow & { password_hash: string | null; failed_attempts: number | null }) | null> {
    const rows = await m.query(
      `SELECT ${COLS}, c.password_hash, c.failed_attempts
         FROM auth_identities i
         JOIN users u ON u.id = i.user_id
         LEFT JOIN user_credentials c ON c.user_id = u.id
        WHERE i.provider = $1 AND i.provider_subject = $2 AND i.status = 'active' AND u.deleted_at IS NULL`,
      [provider, subject],
    );
    return rows[0] ?? null;
  }

  async findById(id: string, m: EntityManager | DataSource = this.ds, lock = false): Promise<AccountRow | null> {
    const rows = await m.query(`SELECT ${COLS} FROM users u WHERE u.id = $1 AND u.deleted_at IS NULL ${lock ? 'FOR UPDATE OF u' : ''}`, [id]);
    return rows[0] ?? null;
  }

  async findByEmail(email: string, m: EntityManager | DataSource = this.ds): Promise<AccountRow | null> {
    const rows = await m.query(`SELECT ${COLS} FROM users u WHERE u.email = $1 AND u.deleted_at IS NULL`, [email]);
    return rows[0] ?? null;
  }

  async roleCodes(userId: string, m: EntityManager | DataSource = this.ds): Promise<string[]> {
    const rows = await m.query(
      `SELECT DISTINCT r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $1 AND ur.revoked_at IS NULL AND r.scope = 'platform' ORDER BY r.code`,
      [userId],
    );
    return rows.map((r: { code: string }) => r.code);
  }

  async summary(a: AccountRow, m: EntityManager | DataSource = this.ds): Promise<UserSummary> {
    const out: UserSummary = {
      id: a.id,
      accountType: a.account_type,
      displayName: a.display_name,
      email: a.email,
      emailVerified: !!a.email_verified_at,
      mobile: a.mobile_e164,
      mobileVerified: !!a.mobile_verified_at,
      roles: await this.roleCodes(a.id, m),
    };
    if (a.account_type === 'driver') {
      const d = (await m.query(`SELECT approval_status, eligibility_status FROM driver_profiles WHERE user_id = $1 AND deleted_at IS NULL`, [a.id]))[0];
      if (d) out.driver = { approvalStatus: d.approval_status, eligibilityStatus: d.eligibility_status };
    }
    return out;
  }

  /** Grants a platform role by code. Only registration/provisioning flows call this (never request input). */
  async grantRole(m: EntityManager, userId: string, roleCode: string, grantedBy: string | null): Promise<void> {
    await m.query(
      `INSERT INTO user_roles (user_id, role_id, granted_by) SELECT $1, id, $3 FROM roles WHERE code = $2`,
      [userId, roleCode, grantedBy],
    );
  }

  async bumpFailed(userId: string): Promise<void> {
    await this.ds.query(`UPDATE user_credentials SET failed_attempts = failed_attempts + 1 WHERE user_id = $1`, [userId]);
  }
}
