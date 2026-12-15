import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { EntityManager } from 'typeorm';
import { returnedRows } from '../auth/crypto/db-rows';
import { cfgPosInt, conflictErr } from '../dispatch/dispatch-support';

/**
 * Pickup verification code (Phase 15.6). A 6-digit code the customer reads out and the driver types in to start the trip.
 *
 *  - The code is NEVER stored. It is derived on demand: otp = HMAC-SHA256(PICKUP_OTP_KEY, "otp|tripId|generation") reduced to 6 digits, so the
 *    customer endpoint can show it again without a plaintext column, and a database dump alone cannot reveal it.
 *  - What is stored is only a keyed verifier: HMAC-SHA256(key, "verify|tripId|generation|code"), 64 hex characters, compared in constant time.
 *  - Every issue bumps `generation`, so each code is fresh and bound to this trip; a code of another trip never verifies.
 *  - Single use: a successful check clears the verifier and sets pin_verified_at. Attempts are counted in pin_attempts and refused past the limit.
 *  - The key is a dedicated secret (PICKUP_OTP_KEY, at least 32 characters). Unset means pickup codes cannot be issued: it fails closed.
 *  - The code is never logged, audited, put in an event or returned by any staff endpoint.
 */
@Injectable()
export class PickupCodeService {
  constructor(private readonly cfg: ConfigService) {}

  private key(): string {
    const k = this.cfg.get<string>('PICKUP_OTP_KEY');
    if (!k || k.length < 32) throw conflictErr('PICKUP_VERIFICATION_NOT_CONFIGURED', 'pickup verification is not configured');
    return k;
  }
  ttlMinutes(): number { return cfgPosInt(this.cfg, 'PICKUP_OTP_TTL_MINUTES') ?? 60; }
  maxAttempts(): number { return cfgPosInt(this.cfg, 'PICKUP_OTP_MAX_ATTEMPTS') ?? 5; }

  codeFor(tripId: string, generation: number): string {
    const n = createHmac('sha256', this.key()).update(`otp|${tripId}|${generation}`).digest().readUInt32BE(0) % 1_000_000;
    return n.toString().padStart(6, '0');
  }
  private verifier(tripId: string, generation: number, code: string): string {
    return createHmac('sha256', this.key()).update(`verify|${tripId}|${generation}|${code}`).digest('hex');
  }
  matches(tripId: string, generation: number, storedHex: string, submitted: string): boolean {
    const a = Buffer.from(this.verifier(tripId, generation, submitted), 'hex'); const b = Buffer.from(storedHex, 'hex');
    return a.length === b.length && timingSafeEqual(a, b);
  }

  /** Issues a fresh code for a trip row the caller has locked: new generation, new verifier, new expiry, attempts reset. */
  async issue(m: EntityManager, tripId: string): Promise<{ generation: number; expiresAt: Date }> {
    const cur = (await m.query(`SELECT pin_generation FROM trips WHERE id = $1 FOR UPDATE`, [tripId]))[0];
    const generation = Number(cur.pin_generation) + 1;
    const hash = this.verifier(tripId, generation, this.codeFor(tripId, generation));
    const r = returnedRows<{ pin_expires_at: string }>(await m.query(
      `UPDATE trips SET pin_generation = $2, start_pin_hash = $3, pin_issued_at = now(), pin_expires_at = now() + ($4::int * interval '1 minute'), pin_attempts = 0, pin_verified_at = NULL, version = version + 1 WHERE id = $1 RETURNING pin_expires_at`,
      [tripId, generation, hash, this.ttlMinutes()]));
    return { generation, expiresAt: new Date(r[0].pin_expires_at) };
  }
}
