import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { RedisService } from '../redis/redis.service';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

@Injectable()
export class RateLimitService {
  constructor(
    private readonly redis: RedisService,
  ) {}

  async consume(
    identifier: string,
    limit: number,
    windowSeconds: number,
  ): Promise<RateLimitResult> {
    const hash = createHash('sha256')
      .update(identifier)
      .digest('hex');

    const key = `sb-travels:rate-limit:${hash}`;

    const script = `
      local current = redis.call('INCR', KEYS[1])

      if current == 1 then
        redis.call('EXPIRE', KEYS[1], ARGV[1])
      end

      local ttl = redis.call('TTL', KEYS[1])

      if ttl < 0 then
        redis.call('EXPIRE', KEYS[1], ARGV[1])
        ttl = tonumber(ARGV[1])
      end

      return { current, ttl }
    `;

    const result = await this.redis.getClient().eval(
      script,
      1,
      key,
      windowSeconds,
    ) as [number, number];

    const [count, ttl] = result;

    return {
      allowed: count <= limit,
      remaining: Math.max(0, limit - count),
      retryAfterSeconds: Math.max(1, ttl),
    };
  }
}
