import { ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AuthConfig } from '../auth.config';
import type { TokenPair } from '../auth.types';

export const REFRESH_COOKIE = 'sb_rt';
export const CSRF_HEADER = 'x-csrf-protection';

/**
 * Chooses how the refresh token reaches the client.
 *   mobile (android/ios/other) → JSON body; the app stores it in platform secure storage
 *   web                        → HttpOnly, Secure (prod), SameSite=Strict cookie scoped to /<prefix>/auth;
 *                                the body omits the token. Cookie-authenticated calls must send
 *                                `X-CSRF-Protection: 1` AND an Origin in CORS_ORIGINS (CSRF defence in depth).
 */
@Injectable()
export class TokenTransport {
  private readonly path: string;

  constructor(private readonly cfg: AuthConfig, config: ConfigService) {
    this.path = `/${config.get<string>('API_PREFIX', 'v1')}/auth`;
  }

  deliver<T extends { tokens: TokenPair }>(reply: FastifyReply, result: T, platform: string | undefined): T {
    if (platform !== 'web') return result;
    this.setCookie(reply, result.tokens.refreshToken, new Date(result.tokens.refreshTokenExpiresAt));
    return { ...result, tokens: { ...result.tokens, refreshToken: undefined as unknown as string } };
  }

  deliverPair(reply: FastifyReply, tokens: TokenPair, viaCookie: boolean): TokenPair {
    if (!viaCookie) return tokens;
    this.setCookie(reply, tokens.refreshToken, new Date(tokens.refreshTokenExpiresAt));
    return { ...tokens, refreshToken: undefined as unknown as string };
  }

  private setCookie(reply: FastifyReply, token: string, expires: Date): void {
    const attrs = [`${REFRESH_COOKIE}=${token}`, `Path=${this.path}`, 'HttpOnly', 'SameSite=Strict', `Expires=${expires.toUTCString()}`];
    if (this.cfg.production) attrs.push('Secure');
    reply.header('Set-Cookie', attrs.join('; '));
  }

  clear(reply: FastifyReply): void {
    reply.header('Set-Cookie', `${REFRESH_COOKIE}=; Path=${this.path}; HttpOnly; SameSite=Strict; Max-Age=0${this.cfg.production ? '; Secure' : ''}`);
  }

  /** Reads the presented refresh token (body wins for mobile). Cookie use is CSRF-checked. */
  read(req: FastifyRequest, bodyToken?: string): { token: string | null; viaCookie: boolean } {
    if (bodyToken) return { token: bodyToken, viaCookie: false };
    const raw = req.headers.cookie;
    const m = typeof raw === 'string' ? new RegExp(`(?:^|;\\s*)${REFRESH_COOKIE}=([A-Za-z0-9_-]{20,200})`).exec(raw) : null;
    if (!m) return { token: null, viaCookie: false };
    const origin = req.headers.origin;
    if (req.headers[CSRF_HEADER] !== '1' || typeof origin !== 'string' || !this.cfg.corsOrigins.includes(origin)) {
      throw new ForbiddenException('Cross-site request rejected');
    }
    return { token: m[1], viaCookie: true };
  }
}
