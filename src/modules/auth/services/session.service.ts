import { returnedRows } from '../crypto/db-rows';
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { AuthConfig } from '../auth.config';
import { randomToken, sanitizeText, sha256Hex } from '../crypto/token.util';
import { TokenService } from '../tokens/token.service';
import type { AuthenticationMethodRef, ClientContext, DeviceInfo, TokenPair } from '../auth.types';

export type SessionAuthMethod = 'google' | 'email_password' | 'mobile_password';
export type SessionRevokeReason = 'logout' | 'logout_all' | 'password_changed' | 'reuse_detected' | 'admin_revoked' | 'expired' | 'mfa_reset' | 'email_changed';

export interface SessionView {
  id: string;
  deviceId: string | null;
  deviceName: string | null;
  platform: string;
  authMethod: string;
  ipAddress: string | null;
  mfaVerified: boolean;
  createdAt: string;
  lastActivityAt: string;
  expiresAt: string;
  revokedAt: string | null;
  revokedReason: string | null;
  current: boolean;
}

const DEVICE_ID_RE = /^[A-Za-z0-9._:@/+=-]{1,200}$/;

export function sanitizeDevice(d: Partial<DeviceInfo> | undefined): DeviceInfo {
  const platform = d?.platform && ['android', 'ios', 'web', 'other'].includes(d.platform) ? d.platform : 'other';
  const deviceId = d?.deviceId && DEVICE_ID_RE.test(d.deviceId) ? d.deviceId : null;
  const deviceName = d?.deviceName ? sanitizeText(d.deviceName, 150) || null : null;
  return { platform, deviceId, deviceName };
}

@Injectable()
export class SessionService {
  constructor(private readonly ds: DataSource, private readonly cfg: AuthConfig, private readonly tokens: TokenService) {}

  /**
   * Creates a session and its first refresh token inside the caller's transaction. The session lifetime
   * (JWT_REFRESH_EXPIRY, 30 days) is ABSOLUTE: refresh tokens never extend `expires_at`.
   */
  async createSession(
    m: EntityManager,
    input: { userId: string; method: SessionAuthMethod; device?: Partial<DeviceInfo>; ctx: ClientContext; mfaVerified?: boolean; amr: AuthenticationMethodRef[] },
  ): Promise<{ sessionId: string; refreshToken: string; refreshExpiresAt: Date; amr: AuthenticationMethodRef[]; mfa: boolean }> {
    const device = sanitizeDevice(input.device);
    const sessionId = randomUUID();
    const familyId = randomUUID();
    const expiresAt = new Date(Date.now() + this.cfg.refreshTtlSeconds * 1000);
    await m.query(
      `INSERT INTO user_sessions (id, user_id, device_id, device_name, platform, auth_method, ip_address, user_agent, refresh_token_family_id, mfa_verified_at, last_activity_at, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now(), $11)`,
      [sessionId, input.userId, device.deviceId, device.deviceName, device.platform, input.method, input.ctx.ip && /^[0-9a-fA-F:.]+$/.test(input.ctx.ip) ? input.ctx.ip : null,
        input.ctx.userAgent ? sanitizeText(input.ctx.userAgent, 300) : null, familyId, input.mfaVerified ? new Date() : null, expiresAt],
    );
    const refreshToken = randomToken();
    await m.query(
      `INSERT INTO refresh_tokens (session_id, token_hash, issued_at, expires_at) VALUES ($1,$2, now(), $3)`,
      [sessionId, sha256Hex(refreshToken), expiresAt],
    );
    return { sessionId, refreshToken, refreshExpiresAt: expiresAt, amr: input.amr, mfa: !!input.mfaVerified };
  }

  async buildPair(userId: string, created: { sessionId: string; refreshToken: string; refreshExpiresAt: Date; amr: AuthenticationMethodRef[]; mfa: boolean }): Promise<TokenPair> {
    const access = await this.tokens.signAccess({ userId, sessionId: created.sessionId, amr: created.amr, mfa: created.mfa });
    return {
      accessToken: access.token,
      accessTokenExpiresIn: access.expiresIn,
      refreshToken: created.refreshToken,
      refreshTokenExpiresAt: created.refreshExpiresAt.toISOString(),
      tokenType: 'Bearer',
    };
  }

  /** Single indexed read used by the JWT guard on every request. */
  async loadForAccess(sessionId: string, userId: string) {
    const rows = await this.ds.query(
      `SELECT s.created_at, s.expires_at, s.step_up_verified_at, s.mfa_verified_at, s.platform, s.device_id, s.last_activity_at, s.revoked_at, s.auth_method,
              u.account_type, u.status, u.deleted_at
         FROM user_sessions s JOIN users u ON u.id = s.user_id
        WHERE s.id = $1 AND s.user_id = $2`,
      [sessionId, userId],
    );
    return rows[0] as
      | { created_at: Date; expires_at: Date; step_up_verified_at: Date | null; mfa_verified_at: Date | null; platform: string; device_id: string | null; last_activity_at: Date; revoked_at: Date | null; auth_method: SessionAuthMethod; account_type: string; status: string; deleted_at: Date | null }
      | undefined;
  }

  /** Activity is written at most once per AUTH_SESSION_ACTIVITY_INTERVAL_SECONDS per session (not per request). */
  async touch(sessionId: string, lastActivityAt: Date): Promise<void> {
    if (Date.now() - lastActivityAt.getTime() < this.cfg.sessionActivityIntervalSeconds * 1000) return;
    await this.ds.query(
      `UPDATE user_sessions SET last_activity_at = now() WHERE id = $1 AND last_activity_at < now() - make_interval(secs => $2)`,
      [sessionId, this.cfg.sessionActivityIntervalSeconds],
    );
  }

  async list(userId: string, currentSessionId: string | null): Promise<SessionView[]> {
    const rows = await this.ds.query(
      `SELECT id, device_id, device_name, platform, auth_method, host(ip_address) AS ip, mfa_verified_at, created_at, last_activity_at, expires_at, revoked_at, revoked_reason
         FROM user_sessions
        WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()
        ORDER BY last_activity_at DESC LIMIT 100`,
      [userId],
    );
    return rows.map((r: Record<string, any>) => this.view(r, currentSessionId));
  }

  async get(userId: string, sessionId: string, currentSessionId: string | null): Promise<SessionView> {
    const rows = await this.ds.query(
      `SELECT id, device_id, device_name, platform, auth_method, host(ip_address) AS ip, mfa_verified_at, created_at, last_activity_at, expires_at, revoked_at, revoked_reason
         FROM user_sessions WHERE id = $1 AND user_id = $2`,
      [sessionId, userId],
    );
    if (!rows[0]) throw new NotFoundException('Session not found');
    return this.view(rows[0], currentSessionId);
  }

  private view(r: Record<string, any>, current: string | null): SessionView {
    return {
      id: r.id, deviceId: r.device_id, deviceName: r.device_name, platform: r.platform, authMethod: r.auth_method, ipAddress: r.ip ?? null,
      mfaVerified: !!r.mfa_verified_at, createdAt: new Date(r.created_at).toISOString(), lastActivityAt: new Date(r.last_activity_at).toISOString(),
      expiresAt: new Date(r.expires_at).toISOString(), revokedAt: r.revoked_at ? new Date(r.revoked_at).toISOString() : null, revokedReason: r.revoked_reason ?? null,
      current: r.id === current,
    };
  }

  /**
   * Revokes sessions and every live refresh token of those sessions in the caller's transaction.
   * `exceptSessionId` keeps one session alive (change-password, "log out other devices").
   * Returns the ids of sessions that actually changed state (idempotent).
   */
  async revoke(m: EntityManager, userId: string, reason: SessionRevokeReason, opts: { sessionId?: string; exceptSessionId?: string } = {}): Promise<string[]> {
    const rows = returnedRows<{ id: string }>(await m.query(
      `UPDATE user_sessions SET revoked_at = now(), revoked_reason = $2
        WHERE user_id = $1 AND revoked_at IS NULL
          AND ($3::uuid IS NULL OR id = $3) AND ($4::uuid IS NULL OR id <> $4)
        RETURNING id`,
      [userId, reason, opts.sessionId ?? null, opts.exceptSessionId ?? null],
    ));
    const ids = rows.map((r) => r.id);
    if (ids.length) {
      await m.query(`UPDATE refresh_tokens SET revoked_at = now() WHERE session_id = ANY($1::uuid[]) AND revoked_at IS NULL`, [ids]);
    }
    return ids;
  }

  /** User-initiated revoke of one specific session; ownership is enforced by the user_id predicate. */
  async assertOwned(userId: string, sessionId: string): Promise<void> {
    const rows = await this.ds.query(`SELECT 1 FROM user_sessions WHERE id = $1 AND user_id = $2`, [sessionId, userId]);
    if (!rows[0]) throw new NotFoundException('Session not found');
  }

  assertNotForeign(ownerId: string, userId: string): void {
    if (ownerId !== userId) throw new ForbiddenException('Insufficient permissions');
  }

  async markStepUp(m: EntityManager | DataSource, sessionId: string): Promise<void> {
    await m.query(`UPDATE user_sessions SET step_up_verified_at = now() WHERE id = $1`, [sessionId]);
  }
}
