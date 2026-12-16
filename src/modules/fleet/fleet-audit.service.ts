import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { sanitizeText } from '../auth/crypto/token.util';
import { sanitizeMetadata } from '../auth/audit/auth-audit.service';
import type { ClientContext } from '../auth/auth.types';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';

/** Stable audit action names. Later fleet batches extend this union (vehicle.*, driver.*, document.*). */
export type FleetAuditAction =
  | `commercial.${string}` | `booking.${string}` | `payment.${string}` | `refund.${string}` | `reconciliation.${string}`
  | `dispatch.${string}` | `tracking.${string}` | `assignment.${string}` | `trip.${string}` | `support.${string}` | `safety.${string}`
  | 'fleet.partner.created' | 'fleet.partner.updated' | 'fleet.partner.viewed'
  | 'fleet.partner.approved' | 'fleet.partner.rejected' | 'fleet.partner.suspended'
  | 'fleet.partner.reinstated' | 'fleet.partner.activated' | 'fleet.partner.deactivated'
  | 'fleet.vehicle_photo.uploaded' | 'fleet.vehicle_photo.primary_changed' | 'fleet.vehicle_photo.reordered' | 'fleet.vehicle_photo.removed'
  | 'fleet.document_policy.created' | 'fleet.document_policy.updated' | 'fleet.document_policy.activated' | 'fleet.document_policy.retired'
  | 'fleet.vehicle.registered' | 'fleet.vehicle.updated' | 'fleet.vehicle.status_changed' | 'fleet.partner_address.created' | 'fleet.partner_address.updated' | 'fleet.partner_address.removed' | 'fleet.category.created' | 'fleet.category.updated' | 'fleet.category.capacity_changed' | 'fleet.category.activated' | 'fleet.category.deactivated' | 'fleet.category.operating_eligibility_changed'
  | 'fleet.document.submitted' | 'fleet.document.scan_completed' | 'fleet.document.scan_requeued' | 'fleet.document.downloaded'
  | 'fleet.document.review_started' | 'fleet.document.approved' | 'fleet.document.rejected' | 'fleet.document.superseded'
  | 'fleet.driver.profile_updated' | 'fleet.driver.licence_updated' | 'fleet.driver.onboarding_submitted' | 'fleet.driver.eligibility_changed'
  | 'fleet.driver.partner_changed' | 'fleet.driver.licence_lookup'
  | 'fleet.driver.approved' | 'fleet.driver.rejected' | 'fleet.driver.changes_requested' | 'fleet.driver.suspended' | 'fleet.driver.reinstated'
  | 'fleet.driver_vehicle.assigned' | 'fleet.driver_vehicle.ended' | 'fleet.driver.availability_changed' | 'fleet.availability_block.created' | 'fleet.availability_block.released'
  | 'fleet.maintenance.scheduled' | 'fleet.maintenance.updated' | 'fleet.maintenance.completed' | 'fleet.maintenance.cancelled' | 'fleet.licence_rule.created' | 'fleet.licence_rule.activated' | 'fleet.licence_rule.retired' | 'fleet.document.expired';

export interface FleetAuditInput {
  action: FleetAuditAction;
  actorUserId: string | null;
  entityType: string;
  entityId: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  reason?: string | null;
  ctx?: Partial<ClientContext>;
}

const IP_RE = /^[0-9a-fA-F:.]+$/;

/**
 * Fleet audit trail (audit_logs) plus versioned domain events (transactional outbox), both written with the caller's
 * transaction so a rolled-back change leaves neither behind. Values are flat, sanitised and limited to field NAMES and
 * non-sensitive states: names, phone numbers, e-mail addresses, tax identifiers, licence numbers, document numbers and
 * storage paths are never recorded here or in an event payload.
 */
@Injectable()
export class FleetAuditService {
  constructor(private readonly outbox: OutboxService) {}

  async record(m: EntityManager, e: FleetAuditInput): Promise<void> {
    const ip = e.ctx?.ip && IP_RE.test(e.ctx.ip) ? e.ctx.ip : null;
    await m.query(
      `INSERT INTO audit_logs (actor_user_id, actor_roles, action, entity_type, entity_id, correlation_id, before_values, after_values, reason, ip_address, user_agent)
       VALUES ($1, '{}'::text[], $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9, $10)`,
      [
        e.actorUserId,
        e.action,
        e.entityType,
        e.entityId,
        e.ctx?.requestId ? sanitizeText(e.ctx.requestId, 100) : null,
        e.before ? JSON.stringify(sanitizeMetadata(e.before)) : null,
        e.after ? JSON.stringify(sanitizeMetadata(e.after)) : null,
        e.reason ? sanitizeText(e.reason, 500) : null,
        ip,
        e.ctx?.userAgent ? sanitizeText(e.ctx.userAgent, 300) : null,
      ],
    );
  }

  /** Versioned event. The envelope is written last so event data can never override it. */
  async publish(m: EntityManager, eventType: string, aggregateType: string, aggregateId: string, data: Record<string, unknown> = {}): Promise<void> {
    await this.outbox.publish(m, {
      eventType,
      aggregateType,
      aggregateId,
      payload: { ...data, version: 1, aggregateId, occurredAt: new Date().toISOString() },
    });
  }
}
