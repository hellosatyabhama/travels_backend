import { HttpException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { RateLimitService } from '../../../infrastructure/security/rate-limit.service';
import { AuthConfig } from '../auth.config';
import { SecretBoxService } from '../crypto/secret-box.service';

/**
 * Authentication-specific limits on top of the global per-IP/route guard. A policy name maps to
 * `[limit, window]` in AuthConfig (documented in docs/security/authentication-rate-limits.md).
 * Keys never contain raw identifiers (keyed hash). Redis outage => 503, never "allow" (fail closed).
 */
@Injectable()
export class AuthRateLimiter {
  constructor(private readonly limiter: RateLimitService, private readonly cfg: AuthConfig, private readonly box: SecretBoxService) {}

  /** Consumes one unit from `policy` for the given key parts. Throws 429 when exhausted. */
  async enforce(policy: string, ...parts: Array<string | null | undefined>): Promise<void> {
    const { limit, windowSeconds } = this.cfg.rateLimit(policy);
    const key = `auth:${policy}:${this.box.hashIdentifier(parts.map((p) => p ?? '-').join('|'))}`;
    let result;
    try {
      result = await this.limiter.consume(key, limit, windowSeconds);
    } catch {
      throw new ServiceUnavailableException('Request protection temporarily unavailable');
    }
    if (!result.allowed) {
      throw new HttpException({ message: 'Too many attempts. Please try again later.', retryAfterSeconds: result.retryAfterSeconds }, 429);
    }
  }

  /** Counts a *failure* only (used where success must not consume budget, e.g. MFA codes). */
  async enforceAll(entries: Array<[string, ...Array<string | null | undefined>]>): Promise<void> {
    for (const [policy, ...parts] of entries) await this.enforce(policy, ...parts);
  }
}
