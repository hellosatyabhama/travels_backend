import {
  CanActivate,
  ExecutionContext,
  HttpException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { FastifyReply, FastifyRequest } from 'fastify';
import {
  RateLimitService,
  RateLimitResult,
} from '../../infrastructure/security/rate-limit.service';
import {
  SKIP_RATE_LIMIT_KEY,
} from '../decorators/skip-rate-limit.decorator';
import {
  RATE_LIMIT_KEY,
  RateLimitOptions,
} from '../decorators/rate-limit.decorator';

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly config: ConfigService,
    private readonly rateLimiter: RateLimitService,
  ) {}

  async canActivate(
    context: ExecutionContext,
  ): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const skip = this.reflector.getAllAndOverride<boolean>(
      SKIP_RATE_LIMIT_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (skip) {
      return true;
    }

    const request =
      context.switchToHttp().getRequest<FastifyRequest>();

    const reply =
      context.switchToHttp().getResponse<FastifyReply>();

    const policy =
      this.reflector.getAllAndOverride<RateLimitOptions>(
        RATE_LIMIT_KEY,
        [context.getHandler(), context.getClass()],
      ) ?? {
        limit: this.config.get<number>('RATE_LIMIT_MAX', 120),
        windowSeconds: this.config.get<number>(
          'RATE_LIMIT_WINDOW_SECONDS',
          60,
        ),
      };

    const route = request.routeOptions?.url ?? 'unknown';

    const identifier = [
      request.ip,
      request.method,
      route,
      policy.limit,
      policy.windowSeconds,
    ].join(':');

    let result: RateLimitResult;

    try {
      result = await this.rateLimiter.consume(
        identifier,
        policy.limit,
        policy.windowSeconds,
      );
    } catch {
      throw new ServiceUnavailableException(
        'Request protection temporarily unavailable',
      );
    }

    reply.header('X-RateLimit-Limit', policy.limit);
    reply.header('X-RateLimit-Remaining', result.remaining);

    if (!result.allowed) {
      reply.header(
        'Retry-After',
        result.retryAfterSeconds,
      );

      throw new HttpException(
        'Too many requests. Please try again later.',
        429,
      );
    }

    return true;
  }
}
