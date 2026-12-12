import { Injectable, UnauthorizedException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuthConfig } from '../auth.config';
import { RedisService } from '../../../infrastructure/redis/redis.service';
import { SecretBoxService } from '../crypto/secret-box.service';
import { randomToken, sha256Hex } from '../crypto/token.util';
import { AuthAuditService } from '../audit/auth-audit.service';
import { AuthRateLimiter } from './auth-rate-limiter.service';
import { SessionService } from './session.service';
import type { AuthenticationMethodRef, ClientContext, TokenPair } from '../auth.types';

const INVALID = 'Invalid or expired refresh token';

/**
 * Single-use refresh token rotation (absolute 30 day session lifetime).
 *
 * Inside one transaction: lock the token row, then its session row (FOR UPDATE), validate everything,
 * mark the presented token used, insert exactly one successor (the partial unique index
 * `uq_refresh_tokens_one_live_per_session` makes a second live successor impossible) and link
 * parent/replacement. Two concurrent requests with the same token serialise on the row lock; the
 * loser sees `used_at` set and takes the reuse/grace path.
 *
 * Reuse handling
 *  - used token presented within AUTH_REFRESH_REUSE_GRACE_SECONDS and an encrypted successor exists in
 *    Redis (written at rotation, same TTL): this is a legitimate retry or race. The same successor is
 *    returned with a fresh access token; no new token is minted and nothing is revoked.
 *  - otherwise it is confirmed reuse (replay/theft): the session and all its tokens are revoked,
 *    `reuse_detected_at/ip` recorded and an event written. The attacker and the victim both lose the session.
 */
@Injectable()
export class RefreshTokenService {
  constructor(
    private readonly ds: DataSource,
    private readonly cfg: AuthConfig,
    private readonly sessions: SessionService,
    private readonly redis: RedisService,
    private readonly box: SecretBoxService,
    private readonly audit: AuthAuditService,
    private readonly limiter: AuthRateLimiter,
  ) {}

  async rotate(presented: string, ctx: ClientContext): Promise<{ pair: TokenPair; userId: string; sessionId: string; replayed: boolean }> {
    if (typeof presented !== 'string' || presented.length < 20 || presented.length > 200) throw new UnauthorizedException(INVALID);
    const hash = sha256Hex(presented);
    await this.limiter.enforce('refresh.ip', ctx.ip);
    await this.limiter.enforce('refresh.session', hash);

    type Outcome =
      | { kind: 'ok'; userId: string; sessionId: string; refreshToken: string; expiresAt: Date; amr: AuthenticationMethodRef[]; mfa: boolean }
      | { kind: 'replay'; userId: string; sessionId: string; refreshToken: string; expiresAt: Date; amr: AuthenticationMethodRef[]; mfa: boolean }
      | { kind: 'reuse'; userId: string; sessionId: string }
      | { kind: 'invalid'; audit?: { userId: string; sessionId: string; reason: string } };

    const outcome = await this.ds.transaction(async (m): Promise<Outcome> => {
      const t = (await m.query(
        `SELECT id, session_id, used_at, revoked_at, expires_at FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE`,
        [hash],
      ))[0] as { id: string; session_id: string; used_at: Date | null; revoked_at: Date | null; expires_at: Date } | undefined;
      if (!t) return { kind: 'invalid' };
      const s = (await m.query(
        `SELECT s.id, s.user_id, s.revoked_at, s.expires_at, s.auth_method, s.mfa_verified_at, u.status, u.deleted_at
           FROM user_sessions s JOIN users u ON u.id = s.user_id WHERE s.id = $1 FOR UPDATE OF s`,
        [t.session_id],
      ))[0] as { id: string; user_id: string; revoked_at: Date | null; expires_at: Date; auth_method: string; mfa_verified_at: Date | null; status: string; deleted_at: Date | null } | undefined;
      if (!s) return { kind: 'invalid' };
      const amr = this.amrFor(s.auth_method, !!s.mfa_verified_at);
      const mfa = !!s.mfa_verified_at;

      if (t.used_at) {
        if (s.revoked_at) return { kind: 'invalid' };
        const withinGrace = Date.now() - new Date(t.used_at).getTime() <= this.cfg.refreshReuseGraceSeconds * 1000;
        if (withinGrace) {
          const cached = await this.readGrace(hash, s.id);
          if (cached) return { kind: 'replay', userId: s.user_id, sessionId: s.id, refreshToken: cached, expiresAt: new Date(Math.min(Date.now() + this.cfg.refreshTtlSeconds * 1000, new Date(s.expires_at).getTime())), amr, mfa };
        }
        await this.sessions.revoke(m, s.user_id, 'reuse_detected', { sessionId: s.id });
        await m.query(`UPDATE refresh_tokens SET reuse_detected_at = now(), reuse_detected_ip = $2 WHERE id = $1`, [t.id, ctx.ip && /^[0-9a-fA-F:.]+$/.test(ctx.ip) ? ctx.ip : null]);
        await this.audit.record({ type: 'refresh_reuse_detected', userId: s.user_id, sessionId: s.id, ctx, metadata: { tokenFamily: 'revoked', graceWindowExceeded: true } }, m);
        return { kind: 'reuse', userId: s.user_id, sessionId: s.id };
      }
      const now = Date.now();
      if (t.revoked_at || s.revoked_at || new Date(t.expires_at).getTime() <= now || new Date(s.expires_at).getTime() <= now || s.deleted_at || s.status !== 'active') {
        return { kind: 'invalid' };
      }
      const next = randomToken();
      const nextExpires = new Date(Math.min(now + this.cfg.refreshTtlSeconds * 1000, new Date(s.expires_at).getTime()));
      await m.query(`UPDATE refresh_tokens SET used_at = now() WHERE id = $1`, [t.id]);
      const ins = await m.query(
        `INSERT INTO refresh_tokens (session_id, token_hash, parent_token_id, issued_at, expires_at) VALUES ($1,$2,$3, now(), $4) RETURNING id`,
        [s.id, sha256Hex(next), t.id, nextExpires],
      );
      await m.query(`UPDATE refresh_tokens SET replaced_by_token_id = $2 WHERE id = $1`, [t.id, ins[0].id]);
      await m.query(`UPDATE user_sessions SET last_activity_at = now() WHERE id = $1`, [s.id]);
      await this.audit.record({ type: 'token_refreshed', userId: s.user_id, sessionId: s.id, ctx }, m);
      // The grace entry is written before commit; if the commit fails the entry is unreachable (the old token is still unused).
      await this.writeGrace(hash, s.id, next);
      return { kind: 'ok', userId: s.user_id, sessionId: s.id, refreshToken: next, expiresAt: nextExpires, amr, mfa };
    });

    if (outcome.kind === 'invalid' || outcome.kind === 'reuse') throw new UnauthorizedException(INVALID);
    const pair = await this.sessions.buildPair(outcome.userId, { sessionId: outcome.sessionId, refreshToken: outcome.refreshToken, refreshExpiresAt: outcome.expiresAt, amr: outcome.amr, mfa: outcome.mfa });
    return { pair, userId: outcome.userId, sessionId: outcome.sessionId, replayed: outcome.kind === 'replay' };
  }

  private amrFor(method: string, mfa: boolean): AuthenticationMethodRef[] {
    const first: AuthenticationMethodRef = method === 'google' ? 'google' : 'pwd';
    return mfa ? [first, 'totp'] : [first];
  }

  private graceKey(oldHash: string): string {
    return `sb-travels:auth:refresh-grace:${oldHash}`;
  }

  private async writeGrace(oldHash: string, sessionId: string, successor: string): Promise<void> {
    if (this.cfg.refreshReuseGraceSeconds <= 0) return;
    const { value } = this.box.encrypt(successor, 'refresh-grace', sessionId);
    await this.redis.getClient().set(this.graceKey(oldHash), value, 'EX', this.cfg.refreshReuseGraceSeconds);
  }

  private async readGrace(oldHash: string, sessionId: string): Promise<string | null> {
    try {
      const v = await this.redis.getClient().get(this.graceKey(oldHash));
      return v ? this.box.decrypt(v, 'refresh-grace', sessionId) : null;
    } catch {
      return null; // cannot prove it is a retry => treat as reuse (fail closed)
    }
  }
}
