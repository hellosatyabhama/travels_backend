import { Injectable, Logger } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { sanitizeText } from '../crypto/token.util';
import { SecretBoxService } from '../crypto/secret-box.service';
import type { ClientContext } from '../auth.types';

export type AuthEventType =
  | 'login_succeeded' | 'login_failed' | 'logout' | 'token_refreshed' | 'refresh_reuse_detected' | 'password_changed'
  | 'password_reset_requested' | 'password_reset_completed' | 'email_verified' | 'mfa_enrolled' | 'mfa_verified' | 'mfa_failed'
  | 'mfa_reset' | 'recovery_code_used' | 'session_revoked' | 'account_locked' | 'account_linked' | 'account_unlinked'
  | 'contact_claim_released' | 'contact_verified' | 'step_up_succeeded' | 'step_up_failed' | 'registration_completed'
  | 'google_authenticated' | 'email_verification_requested' | 'password_set' | 'recovery_codes_regenerated'
  | 'account_provisioned' | 'authorization_denied' | 'role_changed' | 'email_change_requested' | 'email_changed';

export type AuthMethodType = 'google' | 'email_password' | 'mobile_password' | 'totp' | 'recovery_code';

export interface AuthEventInput {
  type: AuthEventType;
  userId?: string | null;
  sessionId?: string | null;
  method?: AuthMethodType | null;
  /** Normalised identifier (email/mobile/subject); stored only as a keyed hash. */
  identifier?: string | null;
  failureReason?: string | null;
  metadata?: Record<string, unknown>;
  ctx?: Partial<ClientContext>;
}

const FORBIDDEN_KEY = /pass(word)?|secret|token|hash|code|otp|authorization|cookie|key|credential/i;

/** Metadata is flat, primitive-only, key-screened and length-limited. */
export function sanitizeMetadata(meta: Record<string, unknown> | undefined): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(meta ?? {})) {
    if (FORBIDDEN_KEY.test(k) && !/^(codes?(Count|Used|Type)|tokenFamily|tokenPurpose|tokenType|hashRehashed)/i.test(k)) continue;
    if (v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) out[sanitizeText(k, 60)] = v;
    else if (typeof v === 'string') out[sanitizeText(k, 60)] = sanitizeText(v, 200);
  }
  return out;
}

const IP_RE = /^[0-9a-fA-F:.]+$/;

@Injectable()
export class AuthAuditService {
  private readonly logger = new Logger(AuthAuditService.name);

  constructor(private readonly ds: DataSource, private readonly box: SecretBoxService) {}

  /**
   * Persists an authentication event. Pass the active transaction manager for events that must commit
   * (or roll back) with the business change; omit it for failures, which must survive a rollback.
   */
  async record(input: AuthEventInput, manager?: EntityManager): Promise<void> {
    const m = manager ?? this.ds.manager;
    const ip = input.ctx?.ip && IP_RE.test(input.ctx.ip) ? input.ctx.ip : null;
    try {
      await m.query(
        `INSERT INTO authentication_events
           (user_id, session_id, event_type, auth_method, identifier_hash, ip_address, user_agent, correlation_id, failure_reason, metadata)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)`,
        [
          input.userId ?? null,
          input.sessionId ?? null,
          input.type,
          input.method ?? null,
          input.identifier ? this.box.hashIdentifier(input.identifier) : null,
          ip,
          input.ctx?.userAgent ? sanitizeText(input.ctx.userAgent, 300) : null,
          input.ctx?.requestId ? sanitizeText(input.ctx.requestId, 100) : null,
          input.failureReason ? sanitizeText(input.failureReason, 100) : null,
          JSON.stringify(sanitizeMetadata(input.metadata)),
        ],
      );
    } catch (e) {
      // Inside a transaction an audit failure must abort the business change; outside, it must not break the response.
      if (manager) throw e;
      this.logger.error(`auth audit write failed type=${input.type}`);
    }
    this.logger.log(`auth_event type=${input.type} user=${input.userId ?? '-'} req=${sanitizeText(input.ctx?.requestId ?? '-', 60)}${input.failureReason ? ` reason=${sanitizeText(input.failureReason, 60)}` : ''}`);
  }
}
