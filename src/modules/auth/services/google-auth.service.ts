import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuthConfig } from '../auth.config';
import { AuthAuditService } from '../audit/auth-audit.service';
import { GoogleIdentityClaims, GoogleIdentityVerifier } from '../google/google-verifier';
import { sanitizeText } from '../crypto/token.util';
import { AccountService, UserSummary } from './account.service';
import { AuthRateLimiter } from './auth-rate-limiter.service';
import { RegistrationService, isUniqueViolation } from './registration.service';
import { SessionService } from './session.service';
import type { ClientContext, DeviceInfo, TokenPair } from '../auth.types';

export type GoogleResult = { status: 'authenticated'; tokens: TokenPair; user: UserSummary; created: boolean };

/**
 * Google Sign-In (customers and drivers). The verified ID token's immutable `sub` is the identity key.
 * An email match with an existing account NEVER links or merges: the caller is told to sign in with
 * the existing method and link Google from an authenticated session (see IdentityService).
 */
@Injectable()
export class GoogleAuthService {
  constructor(
    private readonly ds: DataSource,
    private readonly cfg: AuthConfig,
    private readonly verifier: GoogleIdentityVerifier,
    private readonly accounts: AccountService,
    private readonly registration: RegistrationService,
    private readonly sessions: SessionService,
    private readonly audit: AuthAuditService,
    private readonly limiter: AuthRateLimiter,
  ) {}

  /** Verifies the token; every verification failure is the same generic 401. */
  async verifyToken(idToken: string): Promise<GoogleIdentityClaims> {
    if (!this.cfg.googleEnabled) throw new NotFoundException('Google sign-in is not available');
    try {
      return await this.verifier.verify(idToken);
    } catch {
      throw new UnauthorizedException('Invalid Google credential');
    }
  }

  async signIn(input: { idToken: string; accountType?: 'customer' | 'driver'; device?: Partial<DeviceInfo>; consents?: { legalDocumentId: string }[] }, ctx: ClientContext): Promise<GoogleResult> {
    if (!this.cfg.googleEnabled) throw new NotFoundException('Google sign-in is not available');
    await this.limiter.enforce('google.ip', ctx.ip);
    let claims: GoogleIdentityClaims;
    try {
      claims = await this.verifyToken(input.idToken);
    } catch (e) {
      await this.audit.record({ type: 'login_failed', method: 'google', ctx, failureReason: 'google_token_invalid' });
      throw e;
    }
    await this.limiter.enforce('google.subject', claims.subject);

    const existing = await this.accounts.findByLoginIdentity('google', claims.subject);
    if (existing) {
      if (existing.account_type !== 'customer' && existing.account_type !== 'driver') throw new ForbiddenException('Google sign-in is not available for this account');
      if (existing.deleted_at || existing.status !== 'active') {
        await this.audit.record({ type: 'login_failed', userId: existing.id, method: 'google', identifier: claims.subject, ctx, failureReason: 'account_not_active' });
        throw new ForbiddenException('This account cannot sign in. Contact support.');
      }
      return this.ds.transaction(async (m) => {
        const created = await this.sessions.createSession(m, { userId: existing.id, method: 'google', device: input.device, ctx, amr: ['google'] });
        await m.query(`UPDATE users SET last_login_at = now() WHERE id = $1`, [existing.id]);
        await m.query(`UPDATE auth_identities SET last_used_at = now() WHERE user_id = $1 AND provider = 'google' AND status = 'active'`, [existing.id]);
        await this.audit.record({ type: 'google_authenticated', userId: existing.id, sessionId: created.sessionId, method: 'google', identifier: claims.subject, ctx }, m);
        await this.audit.record({ type: 'login_succeeded', userId: existing.id, sessionId: created.sessionId, method: 'google', identifier: claims.subject, ctx }, m);
        return { status: 'authenticated' as const, tokens: await this.sessions.buildPair(existing.id, created), user: await this.accounts.summary(existing, m), created: false };
      });
    }

    // New Google subject => registration. We rely on the email only when Google asserts it is verified.
    if (!claims.email || !claims.emailVerified) throw new BadRequestException('The Google account must have a verified email address');
    const clash = await this.accounts.findByEmail(claims.email);
    if (clash) {
      await this.audit.record({ type: 'login_failed', userId: clash.id, method: 'google', identifier: claims.subject, ctx, failureReason: 'email_conflict_link_required' });
      throw new ConflictException('An account with this email already exists. Sign in with your existing method, then link Google from your account settings.');
    }
    const accountType = input.accountType ?? 'customer';
    try {
      return await this.ds.transaction(async (m) => {
        const userId = await this.registration.createAccount(m, {
          accountType, displayName: sanitizeText(claims.name ?? claims.email!.split('@')[0], 150), email: claims.email, mobile: null,
          source: 'google', googleSubject: claims.subject, emailVerified: true, consents: input.consents, ctx,
        });
        await this.audit.record({ type: 'registration_completed', userId, method: 'google', identifier: claims.subject, ctx, metadata: { accountType, provider: 'google' } }, m);
        const created = await this.sessions.createSession(m, { userId, method: 'google', device: input.device, ctx, amr: ['google'] });
        await this.audit.record({ type: 'google_authenticated', userId, sessionId: created.sessionId, method: 'google', identifier: claims.subject, ctx, metadata: { newAccount: true } }, m);
        await this.audit.record({ type: 'login_succeeded', userId, sessionId: created.sessionId, method: 'google', identifier: claims.subject, ctx }, m);
        const account = (await this.accounts.findById(userId, m))!;
        return { status: 'authenticated' as const, tokens: await this.sessions.buildPair(userId, created), user: await this.accounts.summary(account, m), created: true };
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException('An account with these details already exists.');
      if (e instanceof ServiceUnavailableException) throw e;
      throw e;
    }
  }
}
