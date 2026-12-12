import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuthConfig } from '../auth.config';
import { AuthAuditService } from '../audit/auth-audit.service';
import { PasswordService } from '../password/password.service';
import { AuthRateLimiter } from './auth-rate-limiter.service';
import { GoogleAuthService } from './google-auth.service';
import { MfaService } from './mfa.service';
import { SessionService } from './session.service';
import type { AuthPrincipal, ClientContext } from '../auth.types';

/**
 * Recent-authentication ("step-up") for sensitive operations. The proof is recorded on the SESSION
 * (`step_up_verified_at`) and honoured for AUTH_STEP_UP_WINDOW_SECONDS by `@RequireRecentAuth()`.
 *   staff           → TOTP code or recovery code (a password alone is never enough)
 *   password users  → current password
 *   Google-only     → fresh Google ID token for the linked subject
 */
@Injectable()
export class StepUpService {
  constructor(
    private readonly ds: DataSource,
    private readonly cfg: AuthConfig,
    private readonly passwords: PasswordService,
    private readonly mfa: MfaService,
    private readonly google: GoogleAuthService,
    private readonly sessions: SessionService,
    private readonly audit: AuthAuditService,
    private readonly limiter: AuthRateLimiter,
  ) {}

  async verify(p: AuthPrincipal, input: { password?: string; code?: string; recoveryCode?: string; idToken?: string }, ctx: ClientContext) {
    if (!p.sessionId) throw new UnauthorizedException('Invalid session');
    await this.limiter.enforce('step_up.user', p.userId);
    const staffMfa = p.accountType === 'staff' && this.cfg.staffMfaRequired;
    let ok = false;
    let method: 'totp' | 'recovery_code' | 'email_password' | 'google' = 'email_password';
    if (staffMfa) {
      if (!input.code === !input.recoveryCode) throw new BadRequestException('Provide a TOTP code or a recovery code');
      if (input.code) {
        method = 'totp';
        ok = await this.ds.transaction(async (m) => (await this.mfa.checkCode(m, p.userId, input.code!, false)) !== null);
      } else {
        method = 'recovery_code';
        await this.limiter.enforce('recovery.user', p.userId);
        ok = await this.ds.transaction((m) => this.mfa.consumeRecoveryCode(m, p.userId, input.recoveryCode!));
      }
    } else {
      const cred = (await this.ds.query(`SELECT password_hash FROM user_credentials WHERE user_id = $1`, [p.userId]))[0];
      if (cred) {
        if (!input.password) throw new BadRequestException('Password required');
        ok = (await this.passwords.verify(cred.password_hash, input.password)).valid;
      } else {
        if (!input.idToken) throw new BadRequestException('A fresh Google credential is required');
        method = 'google';
        const claims = await this.google.verifyToken(input.idToken);
        const own = (await this.ds.query(`SELECT 1 FROM auth_identities WHERE user_id = $1 AND provider = 'google' AND provider_subject = $2 AND status = 'active'`, [p.userId, claims.subject]))[0];
        ok = !!own;
      }
    }
    if (!ok) {
      await this.audit.record({ type: 'step_up_failed', userId: p.userId, sessionId: p.sessionId, method: method === 'email_password' ? 'email_password' : method, ctx, failureReason: 'invalid_proof' });
      throw new UnauthorizedException('Verification failed');
    }
    await this.sessions.markStepUp(this.ds, p.sessionId);
    await this.audit.record({ type: 'step_up_succeeded', userId: p.userId, sessionId: p.sessionId, method, ctx });
    return { verifiedAt: new Date().toISOString(), validForSeconds: this.cfg.stepUpWindowSeconds };
  }
}
