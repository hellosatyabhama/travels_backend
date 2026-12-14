import { TestCtx } from '../support/auth-app';
export { staffToken } from '../customers/support';

/** Minimal valid partner body with fictional data. */
export const partnerBody = (over: Record<string, unknown> = {}) => ({
  partnerType: 'business',
  legalName: `Example Travels ${Math.random().toString(36).slice(2, 8)}`,
  contactName: 'Asha Example',
  contactPhone: '9800000000',
  ...over,
});

let g = 0;
/** A distinct, format-valid GSTIN (the check digit is not verified by the platform). */
export const gstin = () => {
  g += 1;
  const n = String(1000 + (g % 9000)).padStart(4, '0');
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const l = (i: number) => letters[(g * 7 + i) % letters.length];
  return `29${l(1)}${l(2)}${l(3)}${l(4)}${l(5)}${n}${l(6)}1Z5`;
};

export async function auditRows(ctx: TestCtx, partnerId: string) {
  return ctx.ds.query(`SELECT action, actor_user_id, reason, before_values, after_values FROM audit_logs WHERE entity_id = $1 ORDER BY occurred_at, id`, [partnerId]);
}
export async function eventsOf(ctx: TestCtx, partnerId: string) {
  return ctx.ds.query(`SELECT id, event_type, aggregate_type, aggregate_id, payload, status FROM outbox_events WHERE aggregate_id = $1 ORDER BY created_at`, [partnerId]);
}
