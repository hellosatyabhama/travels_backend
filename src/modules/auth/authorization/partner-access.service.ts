import { returnedRows } from '../crypto/db-rows';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { AuthAuditService } from '../audit/auth-audit.service';
import { AuthorizationService } from './authorization.service';
import type { AuthPrincipal, ClientContext } from '../auth.types';

export interface PartnerContext {
  partnerId: string;
  membershipRole: 'owner' | 'manager' | 'staff';
  permissions: Set<string>;
}

/**
 * The ONLY writer of `fleet_partner_users` and partner-scoped `user_roles` (single source of truth).
 *
 *  - membership (fleet_partner_users) answers "who belongs to which partner"
 *  - partner-scoped role assignment (user_roles.partner_id) answers "what may they do there"
 *  - grant = membership then role; end = revoke roles then membership, each in ONE transaction
 *  - a request never selects its own partner: the partner comes from the route and is checked against
 *    active membership + a role scoped to THAT partner, so cross-partner access and context switching fail.
 * The database triggers (fn_check_user_role_assignment / fn_check_partner_membership) are the backstop.
 * Public partner registration is intentionally not offered.
 */
@Injectable()
export class PartnerAccessService {
  constructor(private readonly ds: DataSource, private readonly authz: AuthorizationService, private readonly audit: AuthAuditService) {}

  /** Resolves the partner context or throws 403. Never leaks whether the partner exists. */
  async resolve(p: AuthPrincipal, partnerId: string, requiredPermissions: string[] = []): Promise<PartnerContext> {
    if (!/^[0-9a-f-]{36}$/i.test(partnerId)) throw new ForbiddenException('Insufficient permissions');
    const rows = await this.ds.query(
      `SELECT m.membership_role, array_agg(DISTINCT perm.code) FILTER (WHERE perm.code IS NOT NULL) AS perms
         FROM fleet_partner_users m
         JOIN users u ON u.id = m.user_id AND u.status = 'active' AND u.deleted_at IS NULL AND u.account_type = 'fleet_partner'
         LEFT JOIN user_roles ur ON ur.user_id = m.user_id AND ur.partner_id = m.partner_id AND ur.revoked_at IS NULL
         LEFT JOIN roles r ON r.id = ur.role_id AND r.scope = 'partner'
         LEFT JOIN role_permissions rp ON rp.role_id = r.id
         LEFT JOIN permissions perm ON perm.id = rp.permission_id
        WHERE m.user_id = $1 AND m.partner_id = $2 AND m.is_active
        GROUP BY m.membership_role`,
      [p.userId, partnerId],
    );
    const row = rows[0];
    if (!row) throw new ForbiddenException('Insufficient permissions');
    const permissions = new Set<string>(row.perms ?? []);
    if (requiredPermissions.some((r) => !permissions.has(r))) throw new ForbiddenException('Insufficient permissions');
    return { partnerId, membershipRole: row.membership_role, permissions };
  }

  /** Partners the user may act for (for a partner picker). */
  async listPartners(userId: string): Promise<{ partnerId: string; membershipRole: string }[]> {
    const rows = await this.ds.query(`SELECT partner_id, membership_role FROM fleet_partner_users WHERE user_id = $1 AND is_active`, [userId]);
    return rows.map((r: { partner_id: string; membership_role: string }) => ({ partnerId: r.partner_id, membershipRole: r.membership_role }));
  }

  /** Platform staff reach partner data through platform permissions, never through impersonating membership. */
  async assertPlatformOrPartner(p: AuthPrincipal, partnerId: string, platformPermission: string, partnerPermission: string): Promise<'platform' | 'partner'> {
    if (await this.authz.hasPermissions(p, [platformPermission])) return 'platform';
    await this.resolve(p, partnerId, [partnerPermission]);
    return 'partner';
  }

  async addMemberWithRole(actorId: string, partnerId: string, userId: string, membershipRole: 'owner' | 'manager' | 'staff', roleCode: string, ctx: ClientContext): Promise<void> {
    await this.ds.transaction(async (m) => {
      await this.assertPartner(m, partnerId);
      await m.query(
        `INSERT INTO fleet_partner_users (partner_id, user_id, membership_role, is_active) VALUES ($1,$2,$3,true)
         ON CONFLICT (partner_id, user_id) DO UPDATE SET is_active = true, membership_role = EXCLUDED.membership_role`,
        [partnerId, userId, membershipRole],
      );
      await this.grantRoleInTx(m, actorId, partnerId, userId, roleCode);
      await this.audit.record({ type: 'role_changed', userId, ctx, metadata: { action: 'partner_grant', role: roleCode, partnerId, actor: actorId } }, m);
    });
  }

  async revokeRole(actorId: string, partnerId: string, userId: string, roleCode: string, ctx: ClientContext): Promise<void> {
    await this.ds.transaction(async (m) => {
      const rows = returnedRows(await m.query(
        `UPDATE user_roles ur SET revoked_at = now(), revoked_by = $4 FROM roles r
          WHERE ur.role_id = r.id AND r.code = $3 AND ur.user_id = $1 AND ur.partner_id = $2 AND ur.revoked_at IS NULL RETURNING ur.id`,
        [userId, partnerId, roleCode, actorId],
      ));
      if (!rows.length) throw new NotFoundException('Role assignment not found');
      await this.audit.record({ type: 'role_changed', userId, ctx, metadata: { action: 'partner_revoke', role: roleCode, partnerId, actor: actorId } }, m);
    });
  }

  /** Revokes the partner-scoped roles first, then deactivates the membership (order required by the trigger). */
  async endMembership(actorId: string, partnerId: string, userId: string, ctx: ClientContext): Promise<void> {
    await this.ds.transaction(async (m) => {
      await m.query(
        `UPDATE user_roles ur SET revoked_at = now(), revoked_by = $3 FROM roles r
          WHERE ur.role_id = r.id AND r.scope = 'partner' AND ur.user_id = $1 AND ur.partner_id = $2 AND ur.revoked_at IS NULL`,
        [userId, partnerId, actorId],
      );
      const rows = returnedRows(await m.query(`UPDATE fleet_partner_users SET is_active = false WHERE partner_id = $1 AND user_id = $2 AND is_active RETURNING id`, [partnerId, userId]));
      if (!rows.length) throw new NotFoundException('Membership not found');
      await this.audit.record({ type: 'role_changed', userId, ctx, metadata: { action: 'partner_membership_end', partnerId, actor: actorId } }, m);
    });
  }

  private async grantRoleInTx(m: EntityManager, actorId: string, partnerId: string, userId: string, roleCode: string): Promise<void> {
    const role = (await m.query(`SELECT id, scope FROM roles WHERE code = $1`, [roleCode]))[0];
    if (!role || role.scope !== 'partner') throw new BadRequestException('Not a partner-scoped role');
    try {
      await m.query(`INSERT INTO user_roles (user_id, role_id, partner_id, granted_by) VALUES ($1,$2,$3,$4)`, [userId, role.id, partnerId, actorId]);
    } catch (e) {
      if ((e as { driverError?: { code?: string } }).driverError?.code === '23505') throw new ConflictException('Role already assigned');
      throw e;
    }
  }

  private async assertPartner(m: EntityManager, partnerId: string): Promise<void> {
    if (!(await m.query(`SELECT 1 FROM fleet_partners WHERE id = $1`, [partnerId]))[0]) throw new NotFoundException('Partner not found');
  }
}
