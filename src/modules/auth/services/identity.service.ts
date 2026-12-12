import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { AuthConfig } from '../auth.config';
import { AuthAuditService } from '../audit/auth-audit.service';
import { normalizeMobile } from '../identifiers/identifier.util';
import { PasswordService } from '../password/password.service';
import { AccountService } from './account.service';
import { AuthRateLimiter } from './auth-rate-limiter.service';
import { GoogleAuthService } from './google-auth.service';
import { isUniqueViolation } from './registration.service';
import type { ClientContext } from '../auth.types';

/**
 * Authenticated identity management. Callers must already hold a recent step-up (RecentAuthGuard).
 * Linking is explicit and keyed by the Google subject; there is no email-based merging anywhere.
 */
@Injectable()
export class IdentityService {
  constructor(
    private readonly ds: DataSource,
    private readonly cfg: AuthConfig,
    private readonly accounts: AccountService,
    private readonly google: GoogleAuthService,
    private readonly passwords: PasswordService,
    private readonly audit: AuthAuditService,
    private readonly limiter: AuthRateLimiter,
  ) {}

  async list(userId: string) {
    const a = (await this.accounts.findById(userId))!;
    const ids = await this.ds.query(`SELECT provider, status, verified_at, last_used_at, created_at FROM auth_identities WHERE user_id = $1 AND status <> 'revoked' ORDER BY created_at`, [userId]);
    const hasPassword = !!(await this.ds.query(`SELECT 1 FROM user_credentials WHERE user_id = $1`, [userId]))[0];
    return {
      identities: ids.map((i: Record<string, any>) => ({
        provider: i.provider, status: i.status, verifiedAt: i.verified_at ? new Date(i.verified_at).toISOString() : null,
        lastUsedAt: i.last_used_at ? new Date(i.last_used_at).toISOString() : null, createdAt: new Date(i.created_at).toISOString(),
        usableForSignIn: i.provider === 'google' ? this.cfg.googleEnabled : hasPassword,
      })),
      hasPassword,
      email: { address: a.email, verified: !!a.email_verified_at },
      mobile: {
        number: a.mobile_e164,
        verified: !!a.mobile_verified_at,
        verificationMethod: a.mobile_verification_method,
        usableAsLoginIdentifier: !!a.mobile_e164 && hasPassword && this.cfg.mobilePasswordEnabled,
        usableForRecovery: false,
        note: a.mobile_e164 && !a.mobile_verified_at ? 'Unverified claim: usable as a login identifier with your password only; not proof of ownership and never used for recovery.' : null,
      },
    };
  }

  async linkGoogle(userId: string, accountType: string, idToken: string, ctx: ClientContext, sessionId: string) {
    if (accountType !== 'customer' && accountType !== 'driver') throw new ForbiddenException('Google sign-in is not available for this account');
    await this.limiter.enforce('identity.user', userId);
    const claims = await this.google.verifyToken(idToken);
    try {
      await this.ds.transaction(async (m) => {
        await this.accounts.findById(userId, m, true);
        const own = (await m.query(`SELECT 1 FROM auth_identities WHERE user_id = $1 AND provider = 'google' AND status <> 'revoked'`, [userId]))[0];
        if (own) throw new ConflictException('A Google account is already linked');
        const taken = (await m.query(`SELECT user_id FROM auth_identities WHERE provider = 'google' AND provider_subject = $1 AND status <> 'revoked'`, [claims.subject]))[0];
        if (taken) throw new ConflictException('This Google account is linked to another user');
        await m.query(`INSERT INTO auth_identities (user_id, provider, provider_subject, status, verified_at) VALUES ($1,'google',$2,'active', now())`, [userId, claims.subject]);
        await this.audit.record({ type: 'account_linked', userId, sessionId, method: 'google', identifier: claims.subject, ctx, metadata: { provider: 'google' } }, m);
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException('This Google account is linked to another user');
      throw e;
    }
    return this.list(userId);
  }

  /** Refuses to remove the last usable sign-in method (prevents self lock-out). */
  async unlinkGoogle(userId: string, ctx: ClientContext, sessionId: string) {
    await this.limiter.enforce('identity.user', userId);
    await this.ds.transaction(async (m) => {
      await this.accounts.findById(userId, m, true);
      const g = (await m.query(`SELECT id FROM auth_identities WHERE user_id = $1 AND provider = 'google' AND status <> 'revoked' FOR UPDATE`, [userId]))[0];
      if (!g) throw new NotFoundException('No Google account is linked');
      const hasPassword = !!(await m.query(`SELECT 1 FROM user_credentials WHERE user_id = $1`, [userId]))[0];
      const other = await m.query(`SELECT 1 FROM auth_identities WHERE user_id = $1 AND provider IN ('email_password','mobile_password') AND status = 'active'`, [userId]);
      if (!hasPassword || other.length === 0) throw new ConflictException('Add a password sign-in method before removing Google');
      await m.query(`UPDATE auth_identities SET status = 'revoked', revoked_at = now(), revoked_reason = 'unlinked_by_user' WHERE id = $1`, [g.id]);
      await this.audit.record({ type: 'account_unlinked', userId, sessionId, method: 'google', ctx, metadata: { provider: 'google' } }, m);
    });
    return this.list(userId);
  }

  /** Lets a Google-only user add a password (needs a verified email or a mobile claim to log in with). Requires fresh Google step-up. */
  async setPassword(userId: string, sessionId: string, newPassword: string, ctx: ClientContext) {
    await this.limiter.enforce('identity.user', userId);
    const a = (await this.accounts.findById(userId))!;
    if (!a.email && !a.mobile_e164) throw new BadRequestException('Add an email address or mobile number first');
    const hash = await this.passwords.hashValidated(newPassword, { email: a.email, mobile: a.mobile_e164, displayName: a.display_name });
    await this.ds.transaction(async (m) => {
      await this.accounts.findById(userId, m, true);
      if ((await m.query(`SELECT 1 FROM user_credentials WHERE user_id = $1`, [userId]))[0]) throw new ConflictException('A password is already set. Use change password.');
      await m.query(`INSERT INTO user_credentials (user_id, password_hash, password_algorithm) VALUES ($1,$2,'argon2id')`, [userId, hash]);
      if (a.email && a.email_verified_at) await this.ensureIdentity(m, userId, 'email_password', a.email.toLowerCase());
      if (a.mobile_e164) await this.ensureIdentity(m, userId, 'mobile_password', a.mobile_e164);
      await this.audit.record({ type: 'password_set', userId, sessionId, ctx }, m);
    });
    return this.list(userId);
  }

  private async ensureIdentity(m: EntityManager, userId: string, provider: 'email_password' | 'mobile_password', subject: string): Promise<void> {
    const have = (await m.query(`SELECT 1 FROM auth_identities WHERE user_id = $1 AND provider = $2 AND status <> 'revoked'`, [userId, provider]))[0];
    if (!have) await m.query(`INSERT INTO auth_identities (user_id, provider, provider_subject, status) VALUES ($1,$2,$3,'active')`, [userId, provider, subject]);
  }

  // ───────── mobile ownership ─────────

  /**
   * Claims a mobile number as an UNVERIFIED login identifier. A number already held by anyone (verified or
   * not) is refused with a generic conflict: support-assisted resolution applies (docs/security/mobile-ownership.md).
   */
  async claimMobile(userId: string, rawMobile: string, ctx: ClientContext, sessionId: string) {
    await this.limiter.enforce('identity.user', userId);
    const mobile = normalizeMobile(rawMobile, this.cfg.defaultCallingCode);
    if (!mobile) throw new BadRequestException('Mobile number is not valid');
    try {
      await this.ds.transaction(async (m) => {
        const a = (await this.accounts.findById(userId, m, true))!;
        if (a.mobile_verified_at) throw new ConflictException('A verified mobile number can only be changed through support');
        await m.query(`UPDATE users SET mobile_e164 = $2 WHERE id = $1`, [userId, mobile]);
        await m.query(`UPDATE auth_identities SET status = 'revoked', revoked_at = now(), revoked_reason = 'mobile_replaced' WHERE user_id = $1 AND provider = 'mobile_password' AND status <> 'revoked'`, [userId]);
        const hasPassword = !!(await m.query(`SELECT 1 FROM user_credentials WHERE user_id = $1`, [userId]))[0];
        if (hasPassword && this.cfg.mobilePasswordEnabled) await m.query(`INSERT INTO auth_identities (user_id, provider, provider_subject, status) VALUES ($1,'mobile_password',$2,'active')`, [userId, mobile]);
        await this.audit.record({ type: 'account_linked', userId, sessionId, method: 'mobile_password', identifier: mobile, ctx, metadata: { provider: 'mobile_password', verified: false } }, m);
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException('This mobile number cannot be claimed. Contact support if it is yours.');
      throw e;
    }
    return this.list(userId);
  }

  async releaseMobile(userId: string, ctx: ClientContext, sessionId: string) {
    await this.limiter.enforce('identity.user', userId);
    await this.ds.transaction(async (m) => {
      const a = (await this.accounts.findById(userId, m, true))!;
      if (!a.mobile_e164) throw new NotFoundException('No mobile number is set');
      if (a.mobile_verified_at) throw new ConflictException('A verified mobile number can only be changed through support');
      if (!a.email) throw new ConflictException('Add an email address before removing your only contact');
      await m.query(`UPDATE auth_identities SET status = 'revoked', revoked_at = now(), revoked_reason = 'contact_claim_released' WHERE user_id = $1 AND provider = 'mobile_password' AND status <> 'revoked'`, [userId]);
      await m.query(`UPDATE users SET mobile_e164 = NULL WHERE id = $1`, [userId]);
      await this.audit.record({ type: 'contact_claim_released', userId, sessionId, ctx, metadata: { scope: 'self' } }, m);
    });
    return this.list(userId);
  }
}
