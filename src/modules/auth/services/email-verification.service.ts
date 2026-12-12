import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { AuthConfig } from '../auth.config';
import { AuthAuditService } from '../audit/auth-audit.service';
import { randomToken, sha256Hex } from '../crypto/token.util';
import { AuthMailQueue } from '../mail/auth-mail.service';
import { normalizeEmail } from '../identifiers/identifier.util';
import { AuthRateLimiter } from './auth-rate-limiter.service';
import type { ClientContext } from '../auth.types';

const GENERIC = { message: 'If the address belongs to an account that still needs verification, a message has been sent.' };

@Injectable()
export class EmailVerificationService {
  constructor(
    private readonly ds: DataSource,
    private readonly cfg: AuthConfig,
    private readonly mail: AuthMailQueue,
    private readonly audit: AuthAuditService,
    private readonly limiter: AuthRateLimiter,
  ) {}

  /**
   * Issues a verification token inside the caller's transaction: supersedes (consumes) earlier pending
   * tokens for the user, stores only the SHA-256 hash, binds it to the email, and queues the message.
   */
  async issue(m: EntityManager, userId: string, email: string, ctx?: ClientContext): Promise<void> {
    await m.query(`UPDATE email_verification_tokens SET consumed_at = now() WHERE user_id = $1 AND consumed_at IS NULL`, [userId]);
    const token = randomToken();
    const expiresAt = new Date(Date.now() + this.cfg.emailVerificationTtlSeconds * 1000);
    await m.query(`INSERT INTO email_verification_tokens (user_id, email, token_hash, expires_at) VALUES ($1,$2,$3,$4)`, [userId, email, sha256Hex(token), expiresAt]);
    await this.mail.enqueue(m, { kind: 'email_verification', userId, email, token, expiresAt });
    await this.audit.record({ type: 'email_verification_requested', userId, ctx }, m);
  }

  /** Public, generic response whether or not the address exists / is already verified. */
  async request(rawEmail: string, ctx: ClientContext): Promise<{ message: string }> {
    const email = normalizeEmail(rawEmail);
    await this.limiter.enforce('email_verify_request.ip', ctx.ip);
    if (!email) return GENERIC;
    await this.limiter.enforce('email_verify_request.identifier', email);
    if (!this.cfg.emailVerificationEnabled) return GENERIC;
    await this.ds.transaction(async (m) => {
      const u = (await m.query(`SELECT id FROM users WHERE email = $1 AND email_verified_at IS NULL AND deleted_at IS NULL AND status IN ('active','pending') FOR UPDATE`, [email]))[0];
      if (u) await this.issue(m, u.id, email, ctx);
    });
    return GENERIC;
  }

  /** Verification for an already-authenticated user (resend). */
  async requestForUser(userId: string, ctx: ClientContext): Promise<{ message: string }> {
    await this.limiter.enforce('email_verify_request.ip', ctx.ip);
    await this.limiter.enforce('email_verify_request.identifier', userId);
    if (this.cfg.emailVerificationEnabled) {
      await this.ds.transaction(async (m) => {
        const u = (await m.query(`SELECT id, email::text AS email FROM users WHERE id = $1 AND email IS NOT NULL AND email_verified_at IS NULL AND deleted_at IS NULL FOR UPDATE`, [userId]))[0];
        if (u) await this.issue(m, u.id, u.email, ctx);
      });
    }
    return GENERIC;
  }

  async confirm(token: string, ctx: ClientContext): Promise<{ message: string; emailVerified: true }> {
    await this.limiter.enforce('email_verify_confirm.ip', ctx.ip);
    const fail = (): never => {
      throw new BadRequestException('Invalid or expired verification token');
    };
    if (typeof token !== 'string' || token.length < 20 || token.length > 200) fail();
    const hash = sha256Hex(token);
    const ok = await this.ds.transaction(async (m) => {
      // Row lock serialises concurrent consumption of the same token: exactly one request wins.
      const t = (await m.query(`SELECT id, user_id, email::text AS email, expires_at, consumed_at FROM email_verification_tokens WHERE token_hash = $1 FOR UPDATE`, [hash]))[0];
      if (!t || t.consumed_at || new Date(t.expires_at) <= new Date()) return false;
      const u = (await m.query(`SELECT id, email::text AS email, email_verified_at FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [t.user_id]))[0];
      if (!u || !u.email || u.email.toLowerCase() !== String(t.email).toLowerCase()) return false; // binding: token is only valid for the address it was issued to
      await m.query(`UPDATE email_verification_tokens SET consumed_at = now() WHERE id = $1`, [t.id]);
      await m.query(`UPDATE email_verification_tokens SET consumed_at = now() WHERE user_id = $1 AND consumed_at IS NULL`, [u.id]);
      if (!u.email_verified_at) await m.query(`UPDATE users SET email_verified_at = now() WHERE id = $1`, [u.id]);
      await m.query(`UPDATE auth_identities SET verified_at = now() WHERE user_id = $1 AND provider = 'email_password' AND status <> 'revoked' AND verified_at IS NULL`, [u.id]);
      await this.audit.record({ type: 'email_verified', userId: u.id, ctx, metadata: { alreadyVerified: !!u.email_verified_at } }, m);
      return true;
    });
    if (!ok) fail();
    return { message: 'Email address verified.', emailVerified: true };
  }
}
