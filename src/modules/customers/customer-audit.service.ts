import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { sanitizeText } from '../auth/crypto/token.util';
import { sanitizeMetadata } from '../auth/audit/auth-audit.service';
import type { ClientContext } from '../auth/auth.types';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';

export type CustomerAuditAction =
  | 'customer.profile.updated' | 'customer.profile.repaired' | 'customer.profile_picture.uploaded' | 'customer.profile_picture.replaced'
  | 'customer.profile_picture.removed' | 'customer.address.created' | 'customer.address.updated' | 'customer.address.removed'
  | 'customer.address.default_changed' | 'customer.preferences.updated' | 'customer.privacy.updated' | 'customer.consent.granted'
  | 'customer.consent.withdrawn' | 'customer.legal_document.accepted' | 'customer.emergency_contact.created'
  | 'customer.emergency_contact.updated' | 'customer.emergency_contact.removed' | 'customer.account.deactivated'
  | 'customer.deletion.requested' | 'customer.deletion.cancelled' | 'customer.status.changed' | 'customer.viewed';

export interface CustomerAuditInput {
  action: CustomerAuditAction;
  actorUserId: string | null;
  actorRoles?: string[];
  customerId: string;
  /** Sub-resource touched (address id, contact id ...). Ids only, never personal values. */
  entityType?: string;
  entityId?: string | null;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  reason?: string | null;
  ctx?: Partial<ClientContext>;
}

const IP_RE = /^[0-9a-fA-F:.]+$/;

/**
 * Customer audit trail (audit_logs) plus versioned lifecycle events (transactional outbox).
 * Both are written with the caller's transaction so a rolled-back change leaves neither behind.
 * Values are sanitised, flat and limited to field *names* and non-sensitive states; names, addresses,
 * phone numbers, tokens and storage paths are never recorded.
 */
@Injectable()
export class CustomerAuditService {
  constructor(private readonly outbox: OutboxService) {}

  async record(m: EntityManager, e: CustomerAuditInput): Promise<void> {
    const ip = e.ctx?.ip && IP_RE.test(e.ctx.ip) ? e.ctx.ip : null;
    const sub = e.entityType && e.entityType !== 'customer';
    await m.query(
      `INSERT INTO audit_logs (actor_user_id, actor_roles, action, entity_type, entity_id, correlation_id, before_values, after_values, reason, ip_address, user_agent)
       VALUES ($1, $2::text[], $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, $11)`,
      [
        e.actorUserId,
        e.actorRoles ?? [],
        e.action,
        sub ? e.entityType : 'customer',
        sub ? (e.entityId ?? null) : e.customerId,
        e.ctx?.requestId ? sanitizeText(e.ctx.requestId, 100) : null,
        e.before ? JSON.stringify(sanitizeMetadata(e.before)) : null,
        JSON.stringify(sanitizeMetadata({ ...(e.after ?? {}), ...(sub ? { customerId: e.customerId } : {}) })),
        e.reason ? sanitizeText(e.reason, 500) : null,
        ip,
        e.ctx?.userAgent ? sanitizeText(e.ctx.userAgent, 300) : null,
      ],
    );
  }

  /** Versioned lifecycle event. Payload carries identifiers and the new state only. */
  async publish(m: EntityManager, type: string, customerId: string, data: Record<string, unknown>): Promise<void> {
    await this.outbox.publish(m, {
      eventType: type,
      aggregateType: 'customer',
      aggregateId: customerId,
      payload: { ...data, version: 1, customerId, occurredAt: new Date().toISOString() }, // envelope last: payload data can never override it
    });
  }
}
