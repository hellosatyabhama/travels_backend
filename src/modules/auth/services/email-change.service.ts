import { returnedRows } from '../crypto/db-rows';
import { BadRequestException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuthConfig } from '../auth.config';
import { AuthAuditService } from '../audit/auth-audit.service';
import { randomToken, sha256Hex } from '../crypto/token.util';
import { AuthMailQueue } from '../mail/auth-mail.service';
import { normalizeEmail } from '../identifiers/identifier.util';
import { AuthRateLimiter } from './auth-rate-limiter.service';
import { SessionService } from './session.service';
import type { ClientContext } from '../auth.types';

const GENERIC = { message: 'If the address can be used, a confirmation message has been sent to it. Your current address stays in use until it is confirmed.' };
const NOTICE_TTL_MS = 24 * 3600 * 1000;
const UNIQUE_VIOLATION = '23505';

/**
 * Secure email address change.
 *
 * request: authenticated + recent step-up (controller). Stores only SHA-256 of a single-use token in
 *   email_change_requests (bound to user + current address + requested address). The account email is NOT
 *   touched. A conflicting address silently sends nothing (same response => no enumeration).
 * confirm: proves ownership of the NEW mailbox. One transaction swaps users.email, revokes the old
 *   email_password identity and creates the new one, voids every other pending credential token, revokes
 *   all sessions and refresh tokens, and queues a notice to the previous verified address.
 * Lock order is always users -> email_change_requests. Google identities are never read or written.
 */
@Injectable()
export class EmailChangeService {
  constructor(
    private readonly ds: DataSource,
    private readonly cfg: AuthConfig,
    private readonly mail: AuthMailQueue,
    private readonly audit: AuthAuditService,
    private readonly limiter: AuthRateLimiter,
    private readonly sessions: SessionService,
  ) {}

  async request(userId: string, sessionId: string, rawEmail: string, ctx: ClientContext): Promise<{ message: string }> {
    await this.limiter.enforce('email_change_request.ip', ctx.ip);
    await this.limiter.enforce('email_change_request.user', userId);
    const email = normalizeEmail(rawEmail);
    if (!email) throw new BadRequestException('Enter a valid email address');
    await this.ds.transaction(async (m) => {
      const u = (await m.query(`SELECT id, email::text AS email, email_verified_at, status FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [userId]))[0];
      if (!u || u.status !== 'active') throw new UnprocessableEntityException({ message: 'The account cannot change its email address right now', code: 'EMAIL_CHANGE_NOT_AVAILABLE' });
      if (!u.email) throw new UnprocessableEntityException({ message: 'This account has no email address to replace', code: 'EMAIL_CHANGE_NOT_AVAILABLE' });
      if (u.email.toLowerCase() === email) throw new UnprocessableEntityException({ message: 'This is already the account email address', code: 'EMAIL_UNCHANGED' });
      // A new request supersedes the previous one (and its still-queued message).
      await m.query(`UPDATE email_change_requests SET consumed_at = now() WHERE user_id = $1 AND consumed_at IS NULL`, [userId]);
      const taken = (await m.query(`SELECT 1 FROM users WHERE email = $1 AND id <> $2 AND deleted_at IS NULL`, [email, userId]))[0];
      let deliverable = false;
      if (!taken) {
        const token = randomToken();
        const expiresAt = new Date(Date.now() + this.cfg.emailChangeTtlSeconds * 1000);
        await m.query(`INSERT INTO email_change_requests (user_id, current_email, new_email, token_hash, expires_at) VALUES ($1,$2,$3,$4,$5)`, [userId, u.email, email, sha256Hex(token), expiresAt]);
        await this.mail.enqueue(m, { kind: 'email_change_confirm', userId, email, token, expiresAt });
        deliverable = true;
        if (u.email_verified_at) await this.mail.enqueue(m, { kind: 'email_change_notice', userId, email: u.email, expiresAt: new Date(Date.now() + NOTICE_TTL_MS) });
      }
      await this.audit.record({ type: 'email_change_requested', userId, sessionId, identifier: email, ctx, metadata: { deliverable } }, m);
    });
    return GENERIC;
  }

  async confirm(token: string, ctx: ClientContext): Promise<{ message: string; sessionsRevoked: number }> {
    await this.limiter.enforce('email_change_confirm.ip', ctx.ip);
    const fail = (): never => {
      throw new BadRequestException('Invalid or expired confirmation token');
    };
    if (typeof token !== 'string' || token.length < 20 || token.length > 200) fail();
    const hash = sha256Hex(token);
    await this.limiter.enforce('email_change_confirm.token', hash);
    let outcome: { sessionsRevoked: number } | null;
    try {
      outcome = await this.ds.transaction(async (m) => {
        // Lock order users -> request (matches request()).
        const probe = (await m.query(`SELECT user_id FROM email_change_requests WHERE token_hash = $1`, [hash]))[0];
        if (!probe) return null;
        const u = (await m.query(`SELECT id, email::text AS email, email_verified_at, status FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [probe.user_id]))[0];
        const r = (await m.query(`SELECT id, current_email::text AS current_email, new_email::text AS new_email, expires_at, consumed_at FROM email_change_requests WHERE token_hash = $1 FOR UPDATE`, [hash]))[0];
        if (!u || !r || r.consumed_at || new Date(r.expires_at) <= new Date()) return null;
        await m.query(`UPDATE email_change_requests SET consumed_at = now() WHERE id = $1`, [r.id]);
        // Binding: the account must still own exactly the address the request was issued for, and be usable.
        if (u.status !== 'active' || !u.email || u.email.toLowerCase() !== String(r.current_email).toLowerCase()) return null;
        const taken = (await m.query(`SELECT 1 FROM users WHERE email = $1 AND id <> $2 AND deleted_at IS NULL`, [r.new_email, u.id]))[0];
        if (taken) return null;
        const newEmail = String(r.new_email).toLowerCase();
        const hadPasswordIdentity = returnedRows(await m.query(
          `UPDATE auth_identities SET status = 'revoked', revoked_at = now(), revoked_reason = 'email_changed'
            WHERE user_id = $1 AND provider = 'email_password' AND status <> 'revoked' RETURNING id`, [u.id])).length > 0;
        await m.query(`UPDATE users SET email = $2, email_verified_at = now() WHERE id = $1`, [u.id, newEmail]);
        if (hadPasswordIdentity) {
          await m.query(`INSERT INTO auth_identities (user_id, provider, provider_subject, status, verified_at) VALUES ($1,'email_password',$2,'active', now())`, [u.id, newEmail]);
        }
        // Everything issued for the previous address is void.
        await m.query(`UPDATE email_verification_tokens SET consumed_at = now() WHERE user_id = $1 AND consumed_at IS NULL`, [u.id]);
        await m.query(`UPDATE password_reset_tokens SET consumed_at = now() WHERE user_id = $1 AND consumed_at IS NULL`, [u.id]);
        const revoked = await this.sessions.revoke(m, u.id, 'email_changed');
        await this.audit.record({ type: 'email_changed', userId: u.id, identifier: newEmail, ctx, metadata: { sessionsRevoked: revoked.length, passwordIdentityMoved: hadPasswordIdentity, previousEmailVerified: !!u.email_verified_at } }, m);
        if (u.email_verified_at) await this.mail.enqueue(m, { kind: 'email_changed_notice', userId: u.id, email: u.email, expiresAt: new Date(Date.now() + NOTICE_TTL_MS) });
        return { sessionsRevoked: revoked.length };
      });
    } catch (e) {
      if ((e as { code?: string }).code === UNIQUE_VIOLATION) fail(); // lost a race for the address
      throw e;
    }
    if (!outcome) fail();
    return { message: 'Email address changed. Sign in again with the new address.', sessionsRevoked: outcome!.sessionsRevoked };
  }
}
