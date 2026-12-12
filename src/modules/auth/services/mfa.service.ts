import { returnedRows } from '../crypto/db-rows';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { generateSecret, generateURI, verifySync } from 'otplib';
import * as QRCode from 'qrcode';
import { randomInt } from 'node:crypto';
import { AuthConfig } from '../auth.config';
import { AuthAuditService } from '../audit/auth-audit.service';
import { SecretBoxService } from '../crypto/secret-box.service';
import { RedisService } from '../../../infrastructure/redis/redis.service';
import { AuthRateLimiter } from './auth-rate-limiter.service';
import { AccountService, UserSummary } from './account.service';
import { SessionService, SessionAuthMethod } from './session.service';
import { TokenService } from '../tokens/token.service';
import type { ClientContext, DeviceInfo, TokenPair } from '../auth.types';

export interface LoginContext {
  userId: string;
  method: SessionAuthMethod;
  device?: Partial<DeviceInfo>;
  ip: string | null;
  userAgent: string | null;
}

export type MfaGate =
  | { status: 'mfa_required'; challengeToken: string; challengeExpiresIn: number }
  | { status: 'mfa_enrollment_required'; enrollmentToken: string; enrollmentExpiresIn: number };

export type MfaCompleted = { status: 'authenticated'; tokens: TokenPair; user: UserSummary; recoveryCodes?: string[] };

const RECOVERY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // no look-alike characters
const RECOVERY_CODE_COUNT = 10;
const MAX_CHALLENGE_ATTEMPTS = 5;
const ctxKey = (jti: string) => `sb-travels:auth:login-ctx:${jti}`;
const attemptKey = (jti: string) => `sb-travels:auth:mfa-attempts:${jti}`;

/**
 * TOTP MFA for staff.
 *
 * Challenge state lives in Redis (single use, TTL = token lifetime, attempt counter). Redis is therefore
 * required for staff sign-in and the flow fails closed (503) without it. TOTP secrets are AES-256-GCM
 * encrypted (aad = user id) and are only ever returned once, at setup. Replay protection: an accepted
 * 30 s time step is recorded in `user_mfa.last_accepted_time_step` with a compare-and-set UPDATE, so the
 * same step cannot be accepted twice even under concurrency.
 */
@Injectable()
export class MfaService {
  constructor(
    private readonly ds: DataSource,
    private readonly cfg: AuthConfig,
    private readonly box: SecretBoxService,
    private readonly redis: RedisService,
    private readonly tokens: TokenService,
    private readonly sessions: SessionService,
    private readonly accounts: AccountService,
    private readonly audit: AuthAuditService,
    private readonly limiter: AuthRateLimiter,
  ) {}

  // ───────── stage 1 → gate ─────────

  async gateFor(login: LoginContext): Promise<MfaGate> {
    const enrolled = (await this.ds.query(`SELECT 1 FROM user_mfa WHERE user_id = $1 AND status = 'enabled'`, [login.userId]))[0];
    const purpose = enrolled ? 'mfa_challenge' : 'mfa_enrollment';
    const ttl = enrolled ? this.cfg.mfaChallengeTtlSeconds : this.cfg.mfaEnrollmentTtlSeconds;
    const t = await this.tokens.signRestricted(purpose, login.userId, ttl);
    try {
      await this.redis.getClient().set(ctxKey(t.jti), JSON.stringify(login), 'EX', ttl);
    } catch {
      throw new UnauthorizedException('Sign-in is temporarily unavailable');
    }
    return enrolled
      ? { status: 'mfa_required', challengeToken: t.token, challengeExpiresIn: ttl }
      : { status: 'mfa_enrollment_required', enrollmentToken: t.token, enrollmentExpiresIn: ttl };
  }

  private async loadLogin(jti: string, consume: boolean): Promise<LoginContext> {
    const redis = this.redis.getClient();
    const raw = consume ? await redis.getdel(ctxKey(jti)) : await redis.get(ctxKey(jti));
    if (!raw) throw new UnauthorizedException('Challenge expired or already used');
    return JSON.parse(raw) as LoginContext;
  }

  // ───────── enrolment ─────────

  async setup(userId: string, accountType: string, ctx: ClientContext) {
    this.assertEligible(accountType);
    await this.limiter.enforce('enrollment.user', userId);
    const account = (await this.accounts.findById(userId))!;
    const secret = generateSecret();
    const enc = this.box.encrypt(secret, 'mfa-secret', userId);
    await this.ds.transaction(async (m) => {
      const existing = (await m.query(`SELECT id, status FROM user_mfa WHERE user_id = $1 FOR UPDATE`, [userId]))[0];
      if (existing?.status === 'enabled') throw new ConflictException('TOTP is already enrolled. Ask an administrator to reset it.');
      if (existing) {
        await m.query(`UPDATE user_mfa SET encrypted_secret = $2, encryption_key_version = $3, status = 'pending', verified_at = NULL, last_accepted_time_step = NULL, updated_at = now() WHERE id = $1`, [existing.id, enc.value, enc.version]);
      } else {
        await m.query(`INSERT INTO user_mfa (user_id, encrypted_secret, encryption_key_version, status) VALUES ($1,$2,$3,'pending')`, [userId, enc.value, enc.version]);
      }
    });
    const label = account.email ?? account.id;
    const otpauthUri = generateURI({ strategy: 'totp', issuer: this.cfg.totpIssuer, label, secret, digits: 6, period: 30, algorithm: 'sha1' });
    const qrCodeDataUrl = await QRCode.toDataURL(otpauthUri, { errorCorrectionLevel: 'M', margin: 2 });
    return { secret, otpauthUri, qrCodeDataUrl, expiresAt: new Date(Date.now() + this.cfg.mfaEnrollmentTtlSeconds * 1000).toISOString(), digits: 6, periodSeconds: 30 };
  }

  /** Activates enrolment and creates the first fully privileged session (the enrolment token carries the login context). */
  async confirm(principal: { userId: string; tokenId: string; accountType: string }, code: string, ctx: ClientContext): Promise<MfaCompleted> {
    this.assertEligible(principal.accountType);
    await this.limiter.enforce('mfa_verify.challenge', principal.tokenId);
    await this.limiter.enforce('mfa_verify.user', principal.userId);
    const login = await this.loadLogin(principal.tokenId, false);
    if (login.userId !== principal.userId) throw new UnauthorizedException('Invalid enrollment');
    const result = await this.ds.transaction(async (m) => {
      const row = (await m.query(`SELECT id, status, updated_at FROM user_mfa WHERE user_id = $1 FOR UPDATE`, [principal.userId]))[0];
      if (!row || row.status !== 'pending') throw new BadRequestException('No enrolment in progress');
      if (Date.now() - new Date(row.updated_at).getTime() > this.cfg.mfaEnrollmentTtlSeconds * 1000) throw new BadRequestException('Enrolment expired. Start again.');
      const step = await this.checkCode(m, principal.userId, code, true);
      if (step === null) {
        await this.audit.record({ type: 'mfa_failed', userId: principal.userId, method: 'totp', ctx, failureReason: 'enrollment_code_invalid' });
        throw new UnauthorizedException('Invalid verification code');
      }
      await m.query(`UPDATE user_mfa SET status = 'enabled', verified_at = now(), last_accepted_time_step = $2 WHERE id = $1`, [row.id, step.toString()]);
      const codes = await this.createRecoveryCodes(m, row.id);
      await this.audit.record({ type: 'mfa_enrolled', userId: principal.userId, method: 'totp', ctx }, m);
      const created = await this.sessions.createSession(m, { userId: principal.userId, method: login.method, device: login.device, ctx, mfaVerified: true, amr: [login.method === 'google' ? 'google' : 'pwd', 'totp'] });
      await m.query(`UPDATE users SET last_login_at = now() WHERE id = $1`, [principal.userId]);
      await this.audit.record({ type: 'login_succeeded', userId: principal.userId, sessionId: created.sessionId, method: login.method, ctx, metadata: { mfa: true, viaEnrollment: true } }, m);
      const account = (await this.accounts.findById(principal.userId, m))!;
      return { status: 'authenticated' as const, tokens: await this.sessions.buildPair(principal.userId, created), user: await this.accounts.summary(account, m), recoveryCodes: codes };
    });
    await this.redis.getClient().del(ctxKey(principal.tokenId));
    return result;
  }

  // ───────── stage 2 ─────────

  async verifyChallenge(input: { challengeToken: string; code?: string; recoveryCode?: string }, ctx: ClientContext): Promise<MfaCompleted> {
    if (!input.code === !input.recoveryCode) throw new BadRequestException('Provide either a TOTP code or a recovery code');
    const t = await this.tokens.verify(input.challengeToken, 'mfa_challenge');
    await this.limiter.enforce('mfa_verify.ip', ctx.ip);
    await this.limiter.enforce('mfa_verify.challenge', t.jti);
    await this.limiter.enforce('mfa_verify.user', t.sub);
    if (input.recoveryCode) await this.limiter.enforce('recovery.user', t.sub);
    const redis = this.redis.getClient();
    const attempts = await redis.incr(attemptKey(t.jti)).catch(() => { throw new UnauthorizedException('Sign-in is temporarily unavailable'); });
    if (attempts === 1) await redis.expire(attemptKey(t.jti), this.cfg.mfaChallengeTtlSeconds);
    if (attempts > MAX_CHALLENGE_ATTEMPTS) {
      await redis.del(ctxKey(t.jti));
      throw new UnauthorizedException('Challenge expired or already used');
    }
    const login = await this.loadLogin(t.jti, false);
    if (login.userId !== t.sub) throw new UnauthorizedException('Challenge expired or already used');
    const acct = await this.accounts.findById(t.sub);
    if (!acct || acct.status !== 'active') throw new ForbiddenException('This account cannot sign in. Contact support.');

    const method = input.recoveryCode ? 'recovery_code' : 'totp';
    const done = await this.ds.transaction(async (m) => {
      let ok = false;
      if (input.code) {
        ok = (await this.checkCode(m, t.sub, input.code, false)) !== null;
      } else {
        ok = await this.consumeRecoveryCode(m, t.sub, input.recoveryCode!);
        if (ok) await this.audit.record({ type: 'recovery_code_used', userId: t.sub, method: 'recovery_code', ctx }, m);
      }
      if (!ok) return null;
      // Single use: only the request that atomically removes the context may create the session.
      const taken = await redis.getdel(ctxKey(t.jti));
      if (!taken) throw new UnauthorizedException('Challenge expired or already used'); // rolls back the consumed code
      const created = await this.sessions.createSession(m, { userId: t.sub, method: login.method, device: login.device, ctx, mfaVerified: true, amr: [login.method === 'google' ? 'google' : 'pwd', method === 'totp' ? 'totp' : 'recovery_code'] });
      await m.query(`UPDATE users SET last_login_at = now() WHERE id = $1`, [t.sub]);
      await this.audit.record({ type: 'mfa_verified', userId: t.sub, sessionId: created.sessionId, method, ctx }, m);
      await this.audit.record({ type: 'login_succeeded', userId: t.sub, sessionId: created.sessionId, method: login.method, ctx, metadata: { mfa: true } }, m);
      return { status: 'authenticated' as const, tokens: await this.sessions.buildPair(t.sub, created), user: await this.accounts.summary((await this.accounts.findById(t.sub, m))!, m) };
    });
    if (!done) {
      await this.audit.record({ type: 'mfa_failed', userId: t.sub, method, ctx, failureReason: 'invalid_code' });
      throw new UnauthorizedException('Invalid verification code');
    }
    return done;
  }

  // ───────── shared primitives ─────────

  /** Returns the accepted time step, or null. Records the step atomically to block replay. */
  async checkCode(m: EntityManager, userId: string, code: string, allowPending: boolean): Promise<bigint | null> {
    if (!/^\d{6}$/.test(code)) return null;
    const row = (await m.query(`SELECT id, encrypted_secret, status FROM user_mfa WHERE user_id = $1`, [userId]))[0] as { id: string; encrypted_secret: string; status: string } | undefined;
    if (!row || !(row.status === 'enabled' || (allowPending && row.status === 'pending'))) return null;
    const secret = this.box.decrypt(row.encrypted_secret, 'mfa-secret', userId);
    const r = verifySync({ secret, token: code, epochTolerance: this.cfg.totpToleranceSeconds });
    if (!r.valid) return null;
    // The matched step is derived from the server clock and the reported delta (not from the client).
    const step = BigInt(Math.floor(Date.now() / 1000 / 30) + r.delta);
    const updated = returnedRows(await m.query(
      `UPDATE user_mfa SET last_accepted_time_step = $2 WHERE id = $1 AND (last_accepted_time_step IS NULL OR last_accepted_time_step < $2) RETURNING id`,
      [row.id, step.toString()],
    ));
    return updated.length ? step : null; // zero rows => this step (or a later one) was already accepted: replay
  }

  private codeHash(code: string): string {
    return this.box.hashIdentifier(`recovery|${code.toLowerCase().replace(/[^a-z0-9]/g, '')}`);
  }

  async consumeRecoveryCode(m: EntityManager, userId: string, code: string): Promise<boolean> {
    const rows = returnedRows(await m.query(
      `UPDATE mfa_recovery_codes c SET consumed_at = now()
         FROM user_mfa mf
        WHERE c.user_mfa_id = mf.id AND mf.user_id = $1 AND mf.status = 'enabled' AND c.code_hash = $2 AND c.consumed_at IS NULL
        RETURNING c.id`,
      [userId, this.codeHash(code)],
    ));
    return rows.length === 1;
  }

  /** Replaces all unused codes (old ones are deleted = revoked). Plaintext is returned once and never stored. */
  async createRecoveryCodes(m: EntityManager, userMfaId: string): Promise<string[]> {
    await m.query(`DELETE FROM mfa_recovery_codes WHERE user_mfa_id = $1`, [userMfaId]);
    const codes: string[] = [];
    for (let i = 0; i < RECOVERY_CODE_COUNT; i++) {
      const raw = Array.from({ length: 16 }, () => RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)]).join('');
      const code = raw.match(/.{4}/g)!.join('-');
      codes.push(code);
      await m.query(`INSERT INTO mfa_recovery_codes (user_mfa_id, code_hash) VALUES ($1,$2)`, [userMfaId, this.codeHash(code)]);
    }
    return codes;
  }

  async regenerateRecoveryCodes(userId: string, ctx: ClientContext, sessionId: string | null): Promise<string[]> {
    return this.ds.transaction(async (m) => {
      const row = (await m.query(`SELECT id FROM user_mfa WHERE user_id = $1 AND status = 'enabled' FOR UPDATE`, [userId]))[0];
      if (!row) throw new NotFoundException('TOTP is not enrolled');
      const codes = await this.createRecoveryCodes(m, row.id);
      await this.audit.record({ type: 'recovery_codes_regenerated', userId, sessionId, ctx, metadata: { count: codes.length } }, m);
      return codes;
    });
  }

  async status(userId: string) {
    const row = (await this.ds.query(
      `SELECT mf.status, mf.verified_at, mf.encryption_key_version, (SELECT count(*)::int FROM mfa_recovery_codes c WHERE c.user_mfa_id = mf.id AND c.consumed_at IS NULL) AS remaining
         FROM user_mfa mf WHERE mf.user_id = $1`,
      [userId],
    ))[0];
    return {
      enrolled: row?.status === 'enabled',
      status: (row?.status ?? 'not_enrolled') as string,
      verifiedAt: row?.verified_at ? new Date(row.verified_at).toISOString() : null,
      recoveryCodesRemaining: row?.status === 'enabled' ? (row.remaining as number) : 0,
      requiredForAccount: false,
    };
  }

  /** Admin-assisted reset (see docs/security/mfa-architecture.md). Caller has already authorised and stepped up. */
  async adminReset(actorUserId: string, targetUserId: string, reason: string, ctx: ClientContext): Promise<void> {
    if (actorUserId === targetUserId) throw new ForbiddenException('Administrators cannot reset their own MFA');
    await this.ds.transaction(async (m) => {
      const target = await this.accounts.findById(targetUserId, m, true);
      if (!target) throw new NotFoundException('User not found');
      const row = (await m.query(`SELECT id FROM user_mfa WHERE user_id = $1 FOR UPDATE`, [targetUserId]))[0];
      if (!row) throw new NotFoundException('User has no MFA enrolment');
      await m.query(`DELETE FROM mfa_recovery_codes WHERE user_mfa_id = $1`, [row.id]);
      await m.query(`UPDATE user_mfa SET status = 'disabled', verified_at = NULL, last_accepted_time_step = NULL WHERE id = $1`, [row.id]);
      await m.query(`INSERT INTO mfa_reset_events (user_id, reset_by, reason) VALUES ($1,$2,$3)`, [targetUserId, actorUserId, reason]);
      await this.sessions.revoke(m, targetUserId, 'mfa_reset');
      await this.audit.record({ type: 'mfa_reset', userId: targetUserId, ctx, metadata: { resetBy: actorUserId } }, m);
    });
  }

  private assertEligible(accountType: string): void {
    if (!this.cfg.totpEnabled || accountType !== 'staff') throw new ForbiddenException('TOTP enrolment is not available for this account');
  }
}
