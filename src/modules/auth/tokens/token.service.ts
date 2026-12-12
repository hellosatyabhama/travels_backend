import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import { AuthConfig } from '../auth.config';
import type { AuthenticationMethodRef, TokenPurpose } from '../auth.types';
import { JwtKeyService } from './jwt-key.service';

export interface VerifiedToken {
  sub: string;
  sid?: string;
  jti: string;
  purpose: TokenPurpose;
  amr: AuthenticationMethodRef[];
  mfa: boolean;
  exp: number;
  iat: number;
}

/**
 * Issues and verifies the three JWT purposes. Each purpose has its own audience, so a token of one
 * purpose can never validate as another even before the explicit `purpose` claim check:
 *   access          aud = JWT_AUDIENCE                 authorises the API
 *   mfa_challenge   aud = JWT_AUDIENCE:mfa-challenge   only valid at /auth/mfa/challenge/verify
 *   mfa_enrollment  aud = JWT_AUDIENCE:mfa-enrollment  only valid at /auth/mfa/totp/setup|confirm
 * Algorithm is pinned to RS256 (no `none`, no HS256 substitution). Refresh tokens are opaque, not JWTs.
 */
@Injectable()
export class TokenService {
  constructor(private readonly jwt: JwtService, private readonly keys: JwtKeyService, private readonly cfg: AuthConfig) {}

  private audienceFor(purpose: TokenPurpose): string {
    return purpose === 'access' ? this.cfg.audience : `${this.cfg.audience}:${purpose.replace('_', '-')}`;
  }

  async signAccess(input: { userId: string; sessionId: string; amr: AuthenticationMethodRef[]; mfa: boolean }): Promise<{ token: string; expiresIn: number; jti: string }> {
    const jti = randomUUID();
    const token = await this.jwt.signAsync(
      { sid: input.sessionId, purpose: 'access', amr: input.amr, mfa: input.mfa },
      { algorithm: 'RS256', privateKey: this.keys.privateKey, keyid: this.keys.keyId, issuer: this.cfg.issuer, audience: this.audienceFor('access'), subject: input.userId, expiresIn: this.cfg.accessTtlSeconds, jwtid: jti },
    );
    return { token, expiresIn: this.cfg.accessTtlSeconds, jti };
  }

  async signRestricted(purpose: Exclude<TokenPurpose, 'access'>, userId: string, ttlSeconds: number): Promise<{ token: string; jti: string; expiresIn: number }> {
    const jti = randomUUID();
    const token = await this.jwt.signAsync(
      { purpose },
      { algorithm: 'RS256', privateKey: this.keys.privateKey, keyid: this.keys.keyId, issuer: this.cfg.issuer, audience: this.audienceFor(purpose), subject: userId, expiresIn: ttlSeconds, jwtid: jti },
    );
    return { token, jti, expiresIn: ttlSeconds };
  }

  async verify(token: string, purpose: TokenPurpose): Promise<VerifiedToken> {
    if (typeof token !== 'string' || token.length > 4096 || token.split('.').length !== 3) throw new UnauthorizedException('Invalid or expired token');
    try {
      const header = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8')) as { kid?: string; alg?: string };
      const key = this.keys.publicKeyFor(header.kid);
      if (!key || header.alg !== 'RS256') throw new Error('unknown key');
      const p = await this.jwt.verifyAsync<Record<string, unknown>>(token, { publicKey: key, algorithms: ['RS256'], issuer: this.cfg.issuer, audience: this.audienceFor(purpose) });
      if (p.purpose !== purpose || typeof p.sub !== 'string' || typeof p.jti !== 'string') throw new Error('purpose mismatch');
      if (purpose === 'access' && typeof p.sid !== 'string') throw new Error('missing session');
      return {
        sub: p.sub,
        sid: p.sid as string | undefined,
        jti: p.jti,
        purpose,
        amr: (Array.isArray(p.amr) ? p.amr : []) as AuthenticationMethodRef[],
        mfa: p.mfa === true,
        exp: p.exp as number,
        iat: p.iat as number,
      };
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }
  }
}
