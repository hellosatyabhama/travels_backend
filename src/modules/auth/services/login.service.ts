import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuthConfig } from '../auth.config';
import { AuthAuditService } from '../audit/auth-audit.service';
import { looksLikeEmail, normalizeEmail, normalizeMobile } from '../identifiers/identifier.util';
import { PasswordService } from '../password/password.service';
import { AccountService, AccountRow, UserSummary } from './account.service';
import { AuthRateLimiter } from './auth-rate-limiter.service';
import { MfaGate, MfaService } from './mfa.service';
import { SessionService } from './session.service';
import type { ClientContext, DeviceInfo, TokenPair } from '../auth.types';

export type LoginResult = { status: 'authenticated'; tokens: TokenPair; user: UserSummary } | MfaGate;

const INVALID = 'Invalid credentials';

/**
 * Email/mobile + password sign-in.
 *  - account type and permitted methods come from database records, never from the request
 *  - unknown identifiers and accounts without a password burn the same Argon2 work (timing)
 *  - the same 401 is returned for unknown account, wrong password and disabled login method
 *  - staff: email only, verified email required, MFA mandatory (two stage), no session before MFA
 */
@Injectable()
export class LoginService {
  constructor(
    private readonly ds: DataSource,
    private readonly cfg: AuthConfig,
    private readonly passwords: PasswordService,
    private readonly accounts: AccountService,
    private readonly sessions: SessionService,
    private readonly mfa: MfaService,
    private readonly audit: AuthAuditService,
    private readonly limiter: AuthRateLimiter,
  ) {}

  async login(input: { identifier: string; password: string; device?: Partial<DeviceInfo> }, ctx: ClientContext): Promise<LoginResult> {
    const byEmail = looksLikeEmail(input.identifier);
    const normalized = byEmail ? normalizeEmail(input.identifier) : normalizeMobile(input.identifier, this.cfg.defaultCallingCode);
    const key = normalized ?? `invalid:${input.identifier.slice(0, 64).toLowerCase()}`;
    await this.limiter.enforce('login.ip', ctx.ip);
    await this.limiter.enforce('login.identifier_ip', key, ctx.ip);
    await this.limiter.enforce('login.identifier', key);

    const provider = byEmail ? 'email_password' : 'mobile_password';
    const methodEnabled = byEmail ? this.cfg.emailPasswordEnabled : this.cfg.mobilePasswordEnabled;
    const account = normalized && methodEnabled ? await this.accounts.findByLoginIdentity(provider, normalized) : null;

    if (!account || !account.password_hash) {
      await this.passwords.verifyDummy(input.password);
      return this.fail(null, provider, key, ctx, 'unknown_or_no_credential');
    }
    const { valid, needsRehash } = await this.passwords.verify(account.password_hash, input.password);
    if (!valid) {
      await this.accounts.bumpFailed(account.id).catch(() => undefined);
      return this.fail(account.id, provider, key, ctx, 'bad_password');
    }
    // Credentials proven from here on: it is safe to be specific about account state.
    if (account.account_type === 'staff' && provider !== 'email_password') {
      return this.fail(account.id, provider, key, ctx, 'staff_mobile_login_not_allowed');
    }
    this.assertAccountUsable(account);
    if (account.account_type === 'staff' && !account.email_verified_at) {
      await this.audit.record({ type: 'login_failed', userId: account.id, method: provider, identifier: key, ctx, failureReason: 'staff_email_unverified' });
      throw new ForbiddenException('Verify your email address before signing in. Use the verification link sent to you.');
    }
    if (needsRehash) {
      const fresh = await this.passwords.rehash(input.password);
      await this.ds.query(`UPDATE user_credentials SET password_hash = $2 WHERE user_id = $1`, [account.id, fresh]);
    }

    const mfaRequired = account.account_type === 'staff' && this.cfg.staffMfaRequired;
    if (mfaRequired) {
      await this.ds.query(`UPDATE user_credentials SET failed_attempts = 0 WHERE user_id = $1`, [account.id]);
      await this.audit.record({ type: 'login_succeeded', userId: account.id, method: provider, identifier: key, ctx, metadata: { stage: 'password', mfaPending: true } });
      return this.mfa.gateFor({ userId: account.id, method: provider, device: input.device, ip: ctx.ip, userAgent: ctx.userAgent });
    }

    return this.ds.transaction(async (m) => {
      const created = await this.sessions.createSession(m, { userId: account.id, method: provider, device: input.device, ctx, amr: ['pwd'] });
      await m.query(`UPDATE users SET last_login_at = now() WHERE id = $1`, [account.id]);
      await m.query(`UPDATE user_credentials SET failed_attempts = 0 WHERE user_id = $1`, [account.id]);
      await m.query(`UPDATE auth_identities SET last_used_at = now() WHERE user_id = $1 AND provider = $2 AND status = 'active'`, [account.id, provider]);
      await this.audit.record({ type: 'login_succeeded', userId: account.id, sessionId: created.sessionId, method: provider, identifier: key, ctx }, m);
      return { status: 'authenticated' as const, tokens: await this.sessions.buildPair(account.id, created), user: await this.accounts.summary(account, m) };
    });
  }

  assertAccountUsable(a: Pick<AccountRow, 'status' | 'deleted_at'>): void {
    if (a.deleted_at || a.status !== 'active') throw new ForbiddenException('This account cannot sign in. Contact support.');
  }

  private async fail(userId: string | null, method: 'email_password' | 'mobile_password', identifier: string, ctx: ClientContext, reason: string): Promise<never> {
    await this.audit.record({ type: 'login_failed', userId, method, identifier, ctx, failureReason: reason });
    throw new UnauthorizedException(INVALID);
  }
}
