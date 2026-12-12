import { UnprocessableEntityException, BadRequestException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuthConfig } from '../auth.config';
import { AuthAuditService } from '../audit/auth-audit.service';
import { randomToken, sha256Hex } from '../crypto/token.util';
import { normalizeEmail } from '../identifiers/identifier.util';
import { AuthMailQueue } from '../mail/auth-mail.service';
import { PasswordService } from '../password/password.service';
import { AuthRateLimiter } from './auth-rate-limiter.service';
import { SessionService } from './session.service';
import type { ClientContext } from '../auth.types';

const GENERIC = { message: 'If the address belongs to an account that can be recovered, a message has been sent.' };

@Injectable()
export class PasswordRecoveryService {
  constructor(
    private readonly ds: DataSource,
    private readonly cfg: AuthConfig,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly mail: AuthMailQueue,
    private readonly audit: AuthAuditService,
    private readonly limiter: AuthRateLimiter,
  ) {}

  /**
   * Recovery needs a VERIFIED email and an existing password credential. Google-only accounts therefore
   * receive nothing (they cannot silently acquire a password; they add one while signed in with step-up).
   * Unverified mobile numbers are never a recovery channel. Always answers identically.
   */
  async forgot(rawEmail: string, ctx: ClientContext): Promise<{ message: string }> {
    await this.limiter.enforce('forgot.ip', ctx.ip);
    const email = normalizeEmail(rawEmail);
    if (!email) return GENERIC;
    await this.limiter.enforce('forgot.identifier', email);
    await this.ds.transaction(async (m) => {
      const u = (await m.query(
        `SELECT u.id FROM users u JOIN user_credentials c ON c.user_id = u.id
          WHERE u.email = $1 AND u.email_verified_at IS NOT NULL AND u.deleted_at IS NULL AND u.status = 'active' FOR UPDATE OF u`,
        [email],
      ))[0];
      if (!u) return;
      await m.query(`UPDATE password_reset_tokens SET consumed_at = now() WHERE user_id = $1 AND consumed_at IS NULL`, [u.id]); // supersede
      const token = randomToken();
      const expiresAt = new Date(Date.now() + this.cfg.passwordResetTtlSeconds * 1000);
      await m.query(`INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, requested_ip) VALUES ($1,$2,$3,$4)`, [u.id, sha256Hex(token), expiresAt, ctx.ip && /^[0-9a-fA-F:.]+$/.test(ctx.ip) ? ctx.ip : null]);
      await this.mail.enqueue(m, { kind: 'password_reset', userId: u.id, email, token, expiresAt });
      await this.audit.record({ type: 'password_reset_requested', userId: u.id, identifier: email, ctx }, m);
    });
    return GENERIC;
  }

  /** Atomically consumes the token, replaces the hash and revokes every session. No session is created (staff MFA is not bypassed). */
  async reset(token: string, newPassword: string, ctx: ClientContext): Promise<{ message: string }> {
    await this.limiter.enforce('reset.ip', ctx.ip);
    if (typeof token !== 'string' || token.length < 20 || token.length > 200) throw new BadRequestException('Invalid or expired reset token');
    const hash = sha256Hex(token);
    await this.limiter.enforce('reset.token', hash);
    // Validate the new password before touching the token so a weak password does not burn it.
    this.passwords.assertAcceptable(newPassword);
    const newHash = await this.passwords.hashValidated(newPassword);
    const ok = await this.ds.transaction(async (m) => {
      const t = (await m.query(`SELECT id, user_id, expires_at, consumed_at FROM password_reset_tokens WHERE token_hash = $1 FOR UPDATE`, [hash]))[0];
      if (!t || t.consumed_at || new Date(t.expires_at) <= new Date()) return false;
      const u = (await m.query(`SELECT id, email::text AS email, email_verified_at, display_name, mobile_e164, status FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [t.user_id]))[0];
      if (!u || !u.email_verified_at || u.status !== 'active') return false;
      const cred = (await m.query(`SELECT 1 FROM user_credentials WHERE user_id = $1 FOR UPDATE`, [u.id]))[0];
      if (!cred) return false; // never create a password through recovery
      this.passwords.assertAcceptable(newPassword, { email: u.email, mobile: u.mobile_e164, displayName: u.display_name });
      await m.query(`UPDATE user_credentials SET password_hash = $2, password_changed_at = now(), must_change_password = false, failed_attempts = 0, locked_until = NULL WHERE user_id = $1`, [u.id, newHash]);
      await m.query(`UPDATE password_reset_tokens SET consumed_at = now() WHERE user_id = $1 AND consumed_at IS NULL`, [u.id]);
      const revoked = await this.sessions.revoke(m, u.id, 'password_changed');
      await this.audit.record({ type: 'password_reset_completed', userId: u.id, ctx, metadata: { sessionsRevoked: revoked.length } }, m);
      return true;
    });
    if (!ok) throw new BadRequestException('Invalid or expired reset token');
    return { message: 'Password updated. Sign in again on all devices.' };
  }

  /** Authenticated change: current password is mandatory. Other sessions are revoked; the current one survives. */
  async change(userId: string, sessionId: string, currentPassword: string, newPassword: string, ctx: ClientContext): Promise<{ message: string; sessionsRevoked: number }> {
    await this.limiter.enforce('change_password.user', userId);
    const row = (await this.ds.query(`SELECT c.password_hash, u.email::text AS email, u.mobile_e164, u.display_name FROM user_credentials c JOIN users u ON u.id = c.user_id WHERE c.user_id = $1`, [userId]))[0];
    if (!row) throw new ForbiddenException('This account has no password. Use "set password" instead.');
    const { valid } = await this.passwords.verify(row.password_hash, currentPassword);
    if (!valid) {
      await this.audit.record({ type: 'login_failed', userId, sessionId, ctx, failureReason: 'change_password_bad_current' });
      throw new UnauthorizedException('Current password is incorrect');
    }
    if (currentPassword === newPassword) throw new UnprocessableEntityException('The new password must be different from the current password');
    const newHash = await this.passwords.hashValidated(newPassword, { email: row.email, mobile: row.mobile_e164, displayName: row.display_name });
    return this.ds.transaction(async (m) => {
      await m.query(`UPDATE user_credentials SET password_hash = $2, password_changed_at = now(), must_change_password = false WHERE user_id = $1`, [userId, newHash]);
      const revoked = await this.sessions.revoke(m, userId, 'password_changed', { exceptSessionId: sessionId });
      await this.audit.record({ type: 'password_changed', userId, sessionId, ctx, metadata: { sessionsRevoked: revoked.length } }, m);
      return { message: 'Password changed.', sessionsRevoked: revoked.length };
    });
  }
}
