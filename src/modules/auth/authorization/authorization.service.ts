import { ForbiddenException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { AuthPrincipal } from '../auth.types';

/**
 * Permissions an UNAPPROVED or INELIGIBLE driver keeps. Everything else the DRIVER role carries
 * (trips, assignments, availability, earnings, tracking ...) is withheld until the driver profile is
 * `approved` AND `eligible`. Authentication success alone grants nothing operational.
 */
export const DRIVER_ONBOARDING_PERMISSIONS: ReadonlySet<string> = new Set(['documents:upload_own', 'profile:manage', 'support:create']);

export interface DriverEligibility {
  approvalStatus: string;
  eligibilityStatus: string;
  eligible: boolean;
}

@Injectable()
export class AuthorizationService {
  constructor(private readonly ds: DataSource) {}

  /** Effective PLATFORM permissions, read from the database on every call (role changes apply immediately). */
  async platformPermissions(userId: string, accountType: string): Promise<Set<string>> {
    const rows = await this.ds.query(
      `SELECT DISTINCT p.code FROM user_roles ur
         JOIN roles r ON r.id = ur.role_id AND r.scope = 'platform'
         JOIN role_permissions rp ON rp.role_id = r.id
         JOIN permissions p ON p.id = rp.permission_id
        WHERE ur.user_id = $1 AND ur.revoked_at IS NULL`,
      [userId],
    );
    let perms = new Set<string>(rows.map((r: { code: string }) => r.code));
    if (accountType === 'driver') {
      const e = await this.driverEligibility(userId);
      if (!e.eligible) perms = new Set([...perms].filter((p) => DRIVER_ONBOARDING_PERMISSIONS.has(p)));
    }
    return perms;
  }

  async driverEligibility(userId: string): Promise<DriverEligibility> {
    const r = (await this.ds.query(`SELECT approval_status, eligibility_status FROM driver_profiles WHERE user_id = $1 AND deleted_at IS NULL`, [userId]))[0];
    if (!r) return { approvalStatus: 'none', eligibilityStatus: 'ineligible', eligible: false };
    return { approvalStatus: r.approval_status, eligibilityStatus: r.eligibility_status, eligible: r.approval_status === 'approved' && r.eligibility_status === 'eligible' };
  }

  async roleCodes(userId: string): Promise<Set<string>> {
    const rows = await this.ds.query(`SELECT DISTINCT r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $1 AND ur.revoked_at IS NULL AND r.scope = 'platform'`, [userId]);
    return new Set(rows.map((r: { code: string }) => r.code));
  }

  async hasPermissions(p: AuthPrincipal, required: string[], mode: 'all' | 'any' = 'all'): Promise<boolean> {
    if (!required.length) return true;
    const have = await this.platformPermissions(p.userId, p.accountType);
    return mode === 'all' ? required.every((r) => have.has(r)) : required.some((r) => have.has(r));
  }

  // ───────── ownership ─────────

  /** The caller owns the resource, or holds the override permission. Use for "my X" vs "anyone's X" endpoints. */
  async assertOwnerOrPermission(p: AuthPrincipal, ownerUserId: string, overridePermission?: string): Promise<void> {
    if (p.userId === ownerUserId) return;
    if (overridePermission && (await this.hasPermissions(p, [overridePermission]))) return;
    throw new ForbiddenException('Insufficient permissions');
  }

  assertOwner(p: AuthPrincipal, ownerUserId: string): void {
    if (p.userId !== ownerUserId) throw new ForbiddenException('Insufficient permissions');
  }
}
