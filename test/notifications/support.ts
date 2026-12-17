import { randomUUID } from 'node:crypto';
import { TestCtx, Client, STRONG_PASSWORD, registerCustomer, registerDriver, uniqueEmail } from '../support/auth-app';
import { TokenService } from '../../src/modules/auth/tokens/token.service';
import { DbFactory } from '../../src/database/factories/db-factory';
import { Orchestrator } from '../../src/modules/notifications/orchestrator.service';
import { ProviderRegistry } from '../../src/modules/notifications/delivery/provider-registry';
import { DeliveryService } from '../../src/modules/notifications/delivery/delivery.service';
import { PURPOSES } from '../../src/modules/notifications/core/registry';
import { allowedVariables } from '../../src/modules/notifications/core/renderer';
import type { Channel, ExternalChannel } from '../../src/modules/notifications/core/types';

export const q = (ctx: TestCtx, sql: string, p: unknown[] = []) => ctx.ds.query(sql, p);
export { Client, registerCustomer, registerDriver };

export interface Person { access: string; userId: string; sessionId: string }
const sessionOf = async (ctx: TestCtx, userId: string) => (await q(ctx, `SELECT id FROM user_sessions WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1`, [userId]))[0].id as string;

export async function customer(ctx: TestCtx): Promise<Person & { customerId: string; email: string }> {
  const c = await registerCustomer(new Client(ctx));
  await q(ctx, `UPDATE users SET email_verified_at = now() WHERE id = $1`, [c.userId]);
  return { access: c.access, userId: c.userId, sessionId: await sessionOf(ctx, c.userId), customerId: (await q(ctx, `SELECT id FROM customer_profiles WHERE user_id = $1`, [c.userId]))[0].id, email: c.email };
}
export async function driver(ctx: TestCtx): Promise<Person & { driverId: string }> {
  const d = await registerDriver(new Client(ctx));
  return { access: d.access, userId: d.userId, sessionId: await sessionOf(ctx, d.userId), driverId: (await q(ctx, `SELECT id FROM driver_profiles WHERE user_id = $1`, [d.userId]))[0].id };
}
/** A fleet-partner account with a live session (token signed directly, as the auth suites do). */
export async function partnerUser(ctx: TestCtx): Promise<Person> {
  const u = (await q(ctx, `INSERT INTO users (account_type, status, display_name, email, email_verified_at, provisioning_source) VALUES ('fleet_partner','active','Partner User',$1, now(),'admin_provisioned') RETURNING id`, [uniqueEmail('pu')]))[0];
  const sid = (await q(ctx, `INSERT INTO user_sessions (user_id, platform, auth_method, refresh_token_family_id, expires_at) VALUES ($1,'web','email_password', gen_random_uuid(), now() + interval '1 day') RETURNING id`, [u.id]))[0].id;
  const tokens = ctx.app.get(TokenService);
  return { userId: u.id, sessionId: sid, access: (await tokens.signAccess({ userId: u.id, sessionId: sid, amr: ['pwd'], mfa: false })).token };
}

/** Publishes (idempotently) clearly fictional wording for a purpose/channel so notifications can be created. Real wording is business content; tests never ship any. */
export async function ensureTemplate(ctx: TestCtx, purpose: string, channel: Channel, language = 'en'): Promise<string> {
  const def = PURPOSES[purpose];
  const t = (await q(ctx, `SELECT id FROM notification_templates WHERE event_type = $1 AND channel = $2`, [purpose, channel]))[0];
  if (!t) throw new Error(`no template definition for ${purpose}/${channel}`);
  const live = (await q(ctx, `SELECT id FROM notification_template_versions WHERE template_id = $1 AND language = $2 AND status = 'published'`, [t.id, language]))[0];
  if (live) return live.id;
  const vars = allowedVariables(def, channel).filter((v) => def.variables[v].required).map((v) => `{{${v}}}`).join(' ');
  const next = Number((await q(ctx, `SELECT COALESCE(max(version_number),0)+1 AS n FROM notification_template_versions WHERE template_id = $1 AND language = $2`, [t.id, language]))[0].n);
  const r = await q(ctx, `INSERT INTO notification_template_versions (template_id, version_number, language, subject, body, status, published_at) VALUES ($1,$2,$3,$4,$5,'published', now())
                          ON CONFLICT DO NOTHING RETURNING id`, [t.id, next, language, channel === 'sms' || channel === 'whatsapp' ? null : `TEST ${purpose} ${vars}`.trim(), `TEST wording for ${purpose} ${vars}`.trim()]);
  if (r[0]) return r[0].id;
  return (await q(ctx, `SELECT id FROM notification_template_versions WHERE template_id = $1 AND language = $2 AND status = 'published'`, [t.id, language]))[0].id; // lost a race: someone else published
}
export async function ensureAllTemplates(ctx: TestCtx, except: string[] = []): Promise<void> {
  for (const p of Object.values(PURPOSES).filter((x) => !except.includes(x.purpose))) for (const c of p.channels) await ensureTemplate(ctx, p.purpose, c);
}

/** Writes an outbox event the way the real producers do (inside a transaction, envelope last). */
export async function outbox(ctx: TestCtx, eventType: string, aggregateType: string, aggregateId: string, data: Record<string, unknown> = {}): Promise<string> {
  const r = await q(ctx, `INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload) VALUES ($1,$2,$3,$4::jsonb) RETURNING id`,
    [eventType, aggregateType, aggregateId, JSON.stringify({ ...data, version: 1, aggregateId, occurredAt: new Date().toISOString() })]);
  return r[0].id;
}

/** Runs the orchestrator until nothing is due (other suites' events are processed too, harmlessly). */
/** Test fixture standing in for the approved operator action "activate with this boundary": the production default boundary is the first run's time, so tests would otherwise skip their own earlier events. */
export async function openBoundary(ctx: TestCtx): Promise<void> {
  await q(ctx, `INSERT INTO notification_orchestrator_state (id, activated_at, scan_from) VALUES (1, now() - interval '2 hours', now() - interval '2 hours') ON CONFLICT (id) DO NOTHING`);
}

export async function drain(ctx: TestCtx): Promise<void> {
  await openBoundary(ctx);
  const o = ctx.app.get(Orchestrator);
  for (let i = 0; i < 100; i++) if (!(await o.runBatch(50))) return;
}

export const mock = (ctx: TestCtx, ch: ExternalChannel) => ctx.app.get(ProviderRegistry).mock(ch)!;
export const deliver = (ctx: TestCtx, id: string, ch: ExternalChannel) => ctx.app.get(DeliveryService).deliver(id, ch);
export const notifications = (ctx: TestCtx, userId: string, where = '') => q(ctx, `SELECT * FROM notifications WHERE user_id = $1 AND managed ${where} ORDER BY created_at, id`, [userId]);

/** A booking row for a customer (factory), so booking-based events resolve a real recipient. */
export async function bookingFor(ctx: TestCtx, c: { userId: string; customerId: string }): Promise<{ bookingId: string; bookingNumber: string }> {
  const id = await ctx.ds.transaction(async (m) => { const f = new DbFactory(m); return f.booking({ customerId: c.customerId, quote: await f.quote({ userId: c.userId }) }); });
  return { bookingId: id, bookingNumber: (await q(ctx, `SELECT booking_number FROM bookings WHERE id = $1`, [id]))[0].booking_number };
}

/** Opt a user in to an external channel for every category (explicit consent record in notification_preferences). */
export async function optIn(ctx: TestCtx, userId: string, channel: ExternalChannel, category = '*', enabled = true): Promise<void> {
  await q(ctx, `INSERT INTO notification_preferences (user_id, event_category, channel, is_enabled) VALUES ($1,$2,$3,$4) ON CONFLICT (user_id, event_category, channel) DO UPDATE SET is_enabled = EXCLUDED.is_enabled`, [userId, category, channel, enabled]);
}
export async function registerPushDevice(ctx: TestCtx, p: Person, token = `tok-${randomUUID()}-${randomUUID()}`.slice(0, 60), deviceId = `dev-${randomUUID().slice(0, 10)}`) {
  const r = await new Client(ctx).call('POST', '/notifications/devices', { token: p.access, body: { platform: 'android', provider: 'fcm', token, deviceId } });
  return { r, token, deviceId };
}
void STRONG_PASSWORD;
