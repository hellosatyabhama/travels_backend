import { returnedRows } from '../crypto/db-rows';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuthConfig } from '../auth.config';
import { AuthAuditService } from '../audit/auth-audit.service';
import { normalizeMobile } from '../identifiers/identifier.util';
import { AccountService } from './account.service';
import { SessionService } from './session.service';
import { STAFF_ROLE_CODES, type ClientContext } from '../auth.types';

/**
 * Administrator-only account operations. Controllers guard these with permission + step-up; the rules
 * here are the second line of defence (self-service denied, account-type/role compatibility).
 */
@Injectable()
export class AdminAccountService {
  constructor(
    private readonly ds: DataSource,
    private readonly cfg: AuthConfig,
    private readonly accounts: AccountService,
    private readonly sessions: SessionService,
    private readonly audit: AuthAuditService,
  ) {}

  /** Grants a PLATFORM-scoped role. The database trigger additionally enforces account-type/role compatibility. */
  async grantRole(actorId: string, targetUserId: string, roleCode: string, ctx: ClientContext): Promise<void> {
    if (actorId === targetUserId) throw new ForbiddenException('You cannot change your own roles');
    await this.ds.transaction(async (m) => {
      const t = await this.accounts.findById(targetUserId, m, true);
      if (!t) throw new NotFoundException('User not found');
      const role = (await m.query(`SELECT id, scope, code, account_type FROM roles WHERE code = $1`, [roleCode]))[0];
      if (!role) throw new NotFoundException('Role not found');
      if (role.scope !== 'platform') throw new BadRequestException('Partner-scoped roles are managed through partner membership');
      if (role.account_type !== t.account_type) throw new BadRequestException('This role is not compatible with the account type');
      if (t.account_type === 'staff' && !(STAFF_ROLE_CODES as readonly string[]).includes(role.code)) throw new BadRequestException('Unknown staff role');
      try {
        await m.query(`INSERT INTO user_roles (user_id, role_id, granted_by) VALUES ($1,$2,$3)`, [targetUserId, role.id, actorId]);
      } catch (e) {
        if ((e as { driverError?: { code?: string } }).driverError?.code === '23505') throw new ConflictException('Role already assigned');
        throw e;
      }
      await this.audit.record({ type: 'role_changed', userId: targetUserId, ctx, metadata: { action: 'grant', role: roleCode, actor: actorId } }, m);
    });
  }

  async revokeRole(actorId: string, targetUserId: string, roleCode: string, ctx: ClientContext): Promise<void> {
    if (actorId === targetUserId) throw new ForbiddenException('You cannot change your own roles');
    await this.ds.transaction(async (m) => {
      const rows = returnedRows(await m.query(
        `UPDATE user_roles ur SET revoked_at = now(), revoked_by = $3 FROM roles r
          WHERE ur.role_id = r.id AND ur.user_id = $1 AND r.code = $2 AND r.scope = 'platform' AND ur.revoked_at IS NULL RETURNING ur.id`,
        [targetUserId, roleCode, actorId],
      ));
      if (!rows.length) throw new NotFoundException('Role assignment not found');
      await this.audit.record({ type: 'role_changed', userId: targetUserId, ctx, metadata: { action: 'revoke', role: roleCode, actor: actorId } }, m);
    });
  }

  /**
   * Support-assisted mobile ownership (SMS OTP is disabled). The administrator records out-of-band evidence.
   * An UNVERIFIED claim held by someone else is released (their login identifier is revoked, the account is
   * moved to `contact_required` if it has no other contact). A VERIFIED holder is never displaced.
   */
  async verifyMobileOwnership(actorId: string, userId: string, rawMobile: string, evidence: string, ctx: ClientContext) {
    const mobile = normalizeMobile(rawMobile, this.cfg.defaultCallingCode);
    if (!mobile) throw new BadRequestException('Mobile number is not valid');
    return this.ds.transaction(async (m) => {
      const owner = await this.accounts.findById(userId, m, true);
      if (!owner) throw new NotFoundException('User not found');
      if (owner.mobile_verified_at && owner.mobile_e164 !== mobile) throw new ConflictException('The owner already has a different verified number');
      const holder = (await m.query(`SELECT id, email, mobile_verified_at FROM users WHERE mobile_e164 = $1 AND deleted_at IS NULL FOR UPDATE`, [mobile]))[0];
      let displaced: string | null = null;
      if (holder && holder.id !== userId) {
        if (holder.mobile_verified_at) throw new ConflictException('The number is verified for another account; displacement needs a separate decision');
        await m.query(`UPDATE auth_identities SET status = 'revoked', revoked_at = now(), revoked_reason = 'contact_claim_released' WHERE user_id = $1 AND provider = 'mobile_password' AND status <> 'revoked'`, [holder.id]);
        await m.query(`UPDATE users SET mobile_e164 = NULL, status = CASE WHEN email IS NULL AND status = 'active' THEN 'contact_required' ELSE status END WHERE id = $1`, [holder.id]);
        if (!holder.email) await this.sessions.revoke(m, holder.id, 'admin_revoked');
        await this.audit.record({ type: 'contact_claim_released', userId: holder.id, ctx, metadata: { actor: actorId, reason: 'verified_owner_claim' } }, m);
        displaced = holder.id;
      }
      if (owner.mobile_e164 !== mobile) {
        await m.query(`UPDATE auth_identities SET status = 'revoked', revoked_at = now(), revoked_reason = 'mobile_replaced' WHERE user_id = $1 AND provider = 'mobile_password' AND status <> 'revoked'`, [userId]);
        await m.query(`UPDATE users SET mobile_e164 = $2, mobile_verified_at = NULL, mobile_verification_method = NULL WHERE id = $1`, [userId, mobile]);
      }
      await m.query(`UPDATE users SET mobile_verified_at = now(), mobile_verification_method = 'admin_verified' WHERE id = $1`, [userId]);
      if ((await m.query(`SELECT 1 FROM user_credentials WHERE user_id = $1`, [userId]))[0] && this.cfg.mobilePasswordEnabled) {
        const has = (await m.query(`SELECT 1 FROM auth_identities WHERE user_id = $1 AND provider = 'mobile_password' AND status <> 'revoked'`, [userId]))[0];
        if (!has) await m.query(`INSERT INTO auth_identities (user_id, provider, provider_subject, status, verified_at) VALUES ($1,'mobile_password',$2,'active', now())`, [userId, mobile]);
        else await m.query(`UPDATE auth_identities SET verified_at = now() WHERE user_id = $1 AND provider = 'mobile_password' AND status <> 'revoked'`, [userId]);
      }
      await this.audit.record({ type: 'contact_verified', userId, ctx, metadata: { method: 'admin_verified', actor: actorId, displacedUser: displaced ?? 'none', evidenceLength: evidence.length } }, m);
      return { userId, mobileVerified: true, verificationMethod: 'admin_verified', displacedUserId: displaced };
    });
  }
}
