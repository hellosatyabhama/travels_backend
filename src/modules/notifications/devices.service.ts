import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { SensitiveDataService } from '../../infrastructure/sensitive/sensitive-data.service';
import type { AuthPrincipal } from '../auth/auth.types';
import { returnedRows } from '../auth/crypto/db-rows';

export interface DeviceDto { id: string; platform: string; provider: string; deviceId: string | null; appVersion: string | null; lastSeenAt: string; createdAt: string; current: boolean }
export interface RegisterDevice { platform: 'android' | 'ios' | 'web'; provider: 'fcm' | 'apns' | 'webpush'; token: string; deviceId?: string; appVersion?: string }

const view = (r: any, sessionId: string | null): DeviceDto => ({
  id: r.id, platform: r.platform, provider: r.provider, deviceId: r.device_id, appVersion: r.app_version,
  lastSeenAt: new Date(r.last_seen_at).toISOString(), createdAt: new Date(r.created_at).toISOString(), current: !!sessionId && r.auth_session_id === sessionId,
}); // the token (or any fragment of it) is never part of a response

/**
 * Push-token registry on top of device_tokens. Rules:
 *  - the token is encrypted (SensitiveDataService) and found only by its keyed blind index; it is never returned;
 *  - a token belongs to exactly one account at a time: registering a token that is active for ANOTHER account revokes that row (reason account_switch), so after a
 *    sign-in change on the same phone the previous user stops receiving pushes at once;
 *  - a row is tied to the authentication session that registered it; delivery requires that session to be live (logout / revocation / expiry end eligibility
 *    without any extra write), and the user to be active;
 *  - rows are only ever read or changed through `user_id = <authenticated user>`;
 *  - concurrency: advisory transaction locks on the token hash and on the (user, device) pair serialise racing registrations; the unique partial indexes are the backstop.
 */
@Injectable()
export class DevicesService {
  constructor(private readonly ds: DataSource, private readonly sensitive: SensitiveDataService) {}

  async register(p: AuthPrincipal, dto: RegisterDevice): Promise<DeviceDto> {
    if (!p.sessionId) throw new UnprocessableEntityException({ message: 'DEVICE_SESSION_REQUIRED: a push token can only be registered from a signed-in session', code: 'DEVICE_SESSION_REQUIRED' });
    this.checkPlatform(dto.platform, dto.provider);
    const hash = this.sensitive.blindIndexForInput('device_token.token', dto.token);
    return this.ds.transaction(async (m) => {
      await this.lock(m, hash, `${p.userId}|${dto.deviceId ?? ''}`);
      const same = (await m.query(`SELECT * FROM device_tokens WHERE token_hash = $1 AND revoked_at IS NULL FOR UPDATE`, [hash]))[0];
      if (same && same.user_id === p.userId) {
        const r = returnedRows(await m.query(
          `UPDATE device_tokens SET last_seen_at = now(), auth_session_id = $2, app_version = COALESCE($3, app_version), platform = $4, provider = $5 WHERE id = $1 RETURNING *`,
          [same.id, p.sessionId, dto.appVersion ?? null, dto.platform, dto.provider]));
        return view(r[0], p.sessionId);
      }
      if (same) await this.revoke(m, same.id, 'account_switch'); // the phone now belongs to someone else's session
      if (dto.deviceId) {
        const old = await m.query(`SELECT id FROM device_tokens WHERE user_id = $1 AND device_id = $2 AND revoked_at IS NULL FOR UPDATE`, [p.userId, dto.deviceId]);
        for (const o of old) await this.revoke(m, o.id, 'replaced'); // token rotation on the same device
      }
      return this.insert(m, p, dto, hash);
    });
  }

  /** Replace the token of one of MY devices (provider rotated it). Another user's id answers 404. */
  async replace(p: AuthPrincipal, id: string, token: string): Promise<DeviceDto> {
    if (!p.sessionId) throw new UnprocessableEntityException({ message: 'DEVICE_SESSION_REQUIRED: a push token can only be registered from a signed-in session', code: 'DEVICE_SESSION_REQUIRED' });
    const hash = this.sensitive.blindIndexForInput('device_token.token', token);
    return this.ds.transaction(async (m) => {
      await this.lock(m, hash, `${p.userId}|${id}`);
      const cur = (await m.query(`SELECT * FROM device_tokens WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL FOR UPDATE`, [id, p.userId]))[0];
      if (!cur) throw this.notFound();
      if (cur.token_hash === hash) return view(cur, p.sessionId);
      const other = (await m.query(`SELECT id, user_id FROM device_tokens WHERE token_hash = $1 AND revoked_at IS NULL FOR UPDATE`, [hash]))[0];
      if (other) await this.revoke(m, other.id, other.user_id === p.userId ? 'replaced' : 'account_switch');
      await this.revoke(m, cur.id, 'replaced');
      return this.insert(m, p, { platform: cur.platform, provider: cur.provider, token, deviceId: cur.device_id ?? undefined, appVersion: cur.app_version ?? undefined }, hash);
    });
  }

  async list(p: AuthPrincipal): Promise<DeviceDto[]> {
    const rows = await this.ds.query(`SELECT * FROM device_tokens WHERE user_id = $1 AND revoked_at IS NULL ORDER BY last_seen_at DESC LIMIT 50`, [p.userId]);
    return rows.map((r: any) => view(r, p.sessionId));
  }

  async remove(userId: string, id: string): Promise<void> {
    const r = returnedRows(await this.ds.query(
      `UPDATE device_tokens SET revoked_at = now(), revoked_reason = 'user_removed' WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL RETURNING id`, [id, userId]));
    if (!r.length) throw this.notFound();
  }

  private notFound() { return new NotFoundException({ message: 'DEVICE_NOT_FOUND: device not found', code: 'DEVICE_NOT_FOUND' }); }
  private checkPlatform(platform: string, provider: string) {
    const ok = (platform === 'android' && provider === 'fcm') || (platform === 'ios' && (provider === 'apns' || provider === 'fcm')) || (platform === 'web' && (provider === 'webpush' || provider === 'fcm'));
    if (!ok) throw new UnprocessableEntityException({ message: `DEVICE_PROVIDER_MISMATCH: ${provider} is not valid for ${platform}`, code: 'DEVICE_PROVIDER_MISMATCH' });
  }
  private async lock(m: EntityManager, a: string, b: string) {
    const keys = [a, b].sort(); // fixed order: no deadlock between two racing registrations
    for (const k of keys) await m.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 17))`, [k]);
  }
  private async revoke(m: EntityManager, id: string, reason: string) {
    await m.query(`UPDATE device_tokens SET revoked_at = now(), revoked_reason = $2 WHERE id = $1 AND revoked_at IS NULL`, [id, reason]);
  }
  private async insert(m: EntityManager, p: AuthPrincipal, dto: RegisterDevice, hash: string): Promise<DeviceDto> {
    const id = randomUUID(); // the row id is part of the encryption context, so it is chosen first
    const prot = this.sensitive.protect('device_token.token', id, dto.token);
    try {
      const r = await m.query(
        `INSERT INTO device_tokens (id, user_id, platform, provider, token_encrypted, token_last4, token_hash, device_id, app_version, auth_session_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`, [id, p.userId, dto.platform, dto.provider, prot.encrypted, prot.last4, hash, dto.deviceId ?? null, dto.appVersion ?? null, p.sessionId]);
      return view(r[0], p.sessionId);
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw new ConflictException({ message: 'DEVICE_CONFLICT: the device was registered concurrently, retry', code: 'DEVICE_CONFLICT' });
      throw e;
    }
  }
}
