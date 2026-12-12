import { Injectable } from '@nestjs/common';
import { OAuth2Client } from 'google-auth-library';
import { AuthConfig } from '../auth.config';

export interface GoogleIdentityClaims {
  /** Immutable Google account id: the ONLY identity key. */
  subject: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  /** Which configured client the token was minted for. */
  clientKind: 'web' | 'android' | 'ios';
}

/** Port so tests (and future providers) can substitute verification without live Google credentials. */
export abstract class GoogleIdentityVerifier {
  /** Throws if the token is not a valid, unexpired Google ID token for a configured client. */
  abstract verify(idToken: string): Promise<GoogleIdentityClaims>;
}

const ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];

/**
 * Real verifier using google-auth-library: verifies the RS256 signature against Google's published
 * certificates, expiry, and audience (must be one of the configured client ids). We then re-check the
 * issuer and, when present, `azp`. The raw token is never stored or logged.
 */
@Injectable()
export class GoogleLibraryVerifier extends GoogleIdentityVerifier {
  private readonly client = new OAuth2Client();

  constructor(private readonly cfg: AuthConfig) {
    super();
  }

  async verify(idToken: string): Promise<GoogleIdentityClaims> {
    const ids = this.cfg.googleClientIds;
    const audiences = Object.values(ids);
    if (!this.cfg.googleEnabled || audiences.length === 0) throw new Error('google disabled');
    if (typeof idToken !== 'string' || idToken.length > 4096) throw new Error('malformed');
    const ticket = await this.client.verifyIdToken({ idToken, audience: audiences });
    const p = ticket.getPayload();
    if (!p || !p.sub || !p.iss || !ISSUERS.includes(p.iss)) throw new Error('bad issuer');
    const kindOf = (id?: string | null): GoogleIdentityClaims['clientKind'] | null =>
      !id ? null : id === ids.web ? 'web' : id === ids.android ? 'android' : id === ids.ios ? 'ios' : null;
    const aud = kindOf(typeof p.aud === 'string' ? p.aud : null);
    if (!aud) throw new Error('bad audience');
    if (p.azp && !kindOf(p.azp)) throw new Error('unauthorized party');
    return { subject: p.sub, email: p.email ? p.email.toLowerCase() : null, emailVerified: p.email_verified === true, name: p.name ?? null, clientKind: kindOf(p.azp) ?? aud };
  }
}
