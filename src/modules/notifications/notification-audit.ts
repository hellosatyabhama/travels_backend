import { EntityManager } from 'typeorm';

/** Audit row for an administrative notification action. Values are states and counters only: never a message body, address, token or credential. */
export async function auditNotification(m: EntityManager, a: {
  actorUserId: string; action: string; entityType: string; entityId: string; before?: Record<string, unknown>; after?: Record<string, unknown>; reason?: string | null; requestId?: string | null;
}): Promise<void> {
  await m.query(
    `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, correlation_id, before_values, after_values, reason) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8)`,
    [a.actorUserId, a.action, a.entityType, a.entityId, a.requestId ?? null, a.before ? JSON.stringify(a.before) : null, JSON.stringify(a.after ?? {}), a.reason ?? null]);
}
