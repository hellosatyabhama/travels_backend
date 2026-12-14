import { getQueueToken } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { Job, Queue } from 'bullmq';
import { Client, TestCtx, createAuthApp, registerCustomer } from '../support/auth-app';
import { OutboxDispatcher } from '../../src/infrastructure/outbox/outbox-dispatcher.service';
import { OutboxConsumerRegistry, OutboxJobData, OutboxRouter, UnroutableOutboxEventError } from '../../src/infrastructure/outbox/outbox-consumers';
import { OutboxService } from '../../src/infrastructure/outbox/outbox.service';
import { QueueNames } from '../../src/jobs/queues/queue-names';
import { publishDoc, staffToken } from './support';

/** Contract of every customer lifecycle event (version 1): allowed payload keys on top of the envelope. */
const CONTRACT: Record<string, string[]> = {
  'customer.consent.granted': ['documentId', 'docType', 'documentVersion'],
  'customer.consent.withdrawn': ['documentId', 'docType'],
  'customer.legal.accepted': ['documentId', 'docType', 'documentVersion'],
  'customer.account.deactivated': ['userId', 'status'],
  'customer.deletion.requested': ['requestId'],
  'customer.deletion.cancelled': ['requestId'],
  'customer.status.changed': ['userId', 'from', 'to'],
};
const ENVELOPE = ['version', 'customerId', 'occurredAt'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('customer lifecycle events and the outbox dispatcher', () => {
  let ctx: TestCtx; let queue: Queue; let outbox: OutboxService;
  beforeAll(async () => { ctx = await createAuthApp(); queue = ctx.app.get<Queue>(getQueueToken(QueueNames.OUTBOX)); outbox = ctx.app.get(OutboxService); });
  afterAll(async () => { await ctx.close(); });

  const eventsOf = (customerId: string) => ctx.ds.query(`SELECT id, event_type, aggregate_type, aggregate_id, payload, status, attempts FROM outbox_events WHERE aggregate_id = $1 ORDER BY created_at`, [customerId]);

  it('every lifecycle event is stable, versioned, keyed by the customer, minimal and free of personal data or secrets', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c, { mobile: '+919812345678', displayName: 'Meera Fictional' });
    const customerId = (await c.get('/me', reg.access)).data.customerId as string;
    const mkt = await publishDoc(ctx, 'marketing_consent'); const terms = await publishDoc(ctx, 'terms_and_conditions');
    const g = await c.post('/me/consents', { legalDocumentId: mkt.id }, reg.access);
    await c.post(`/me/consents/${g.data.consentId}/withdraw`, {}, reg.access);
    await c.post('/me/legal-acceptances', { legalDocumentId: terms.id }, reg.access);
    await c.post('/me/deletion-request', { confirmation: 'DELETE', reason: 'private reason text' }, reg.access);
    await c.del('/me/deletion-request', reg.access);
    const admin = await staffToken(ctx, 'ADMIN');
    await c.call('PATCH', `/admin/customers/${customerId}/status`, { token: admin.access, body: { status: 'suspended', reason: 'secret internal reason' } });
    await c.call('PATCH', `/admin/customers/${customerId}/status`, { token: admin.access, body: { status: 'active', reason: 'secret internal reason' } });
    const login = await c.post('/auth/login', { identifier: reg.email, password: reg.password, device: { deviceId: 'dev-lifecycle-1', deviceName: 'x', platform: 'android' } });
    await c.post('/me/deactivate', { confirmation: 'DEACTIVATE', reason: 'private reason text' }, login.data.tokens.accessToken);

    const events = await eventsOf(customerId);
    expect(new Set(events.map((e: any) => e.event_type))).toEqual(new Set(Object.keys(CONTRACT)));
    for (const e of events) {
      expect(e.aggregate_type).toBe('customer');
      expect(e.aggregate_id).toBe(customerId);
      expect(e.id).toMatch(UUID); // the idempotency key consumers deduplicate on (also the BullMQ job id)
      expect(Object.keys(e.payload).sort()).toEqual([...ENVELOPE, ...CONTRACT[e.event_type]].sort());
      expect(e.payload.version).toBe(1);
      expect(e.payload.customerId).toBe(customerId);
      expect(new Date(e.payload.occurredAt).toISOString()).toBe(e.payload.occurredAt);
      expect(e.status).toBe('pending'); // nothing is consumed yet: durable in PostgreSQL
      expect(e.attempts).toBe(0);
    }
    const everything = JSON.stringify(events);
    for (const forbidden of [reg.email, reg.password, '+919812345678', 'Meera', 'private reason', 'secret internal reason', 'customers/', 'Bearer', 'token', 'hash']) expect(everything).not.toContain(forbidden);
  });

  it('an event is written in the business transaction: a rolled-back change leaves no event', async () => {
    const customerId = randomUUID();
    await expect(ctx.ds.transaction(async (m) => {
      await outbox.publish(m, { eventType: 'customer.status.changed', aggregateType: 'customer', aggregateId: customerId, payload: { version: 1 } });
      throw new Error('rollback');
    })).rejects.toThrow('rollback');
    expect(await eventsOf(customerId)).toHaveLength(0);
  });

  describe('routing: events without a consumer are neither lost nor retried in a loop', () => {
    const publish = (type: string) => ctx.ds.transaction((m) => outbox.publish(m, { eventType: type, aggregateType: 'test', aggregateId: randomUUID(), payload: { n: 1 } }));
    const dispatcherFor = (registry: OutboxConsumerRegistry) => new OutboxDispatcher(ctx.ds, queue, registry);

    it('an unrouted event stays pending and untouched, however often the scheduler polls; nothing reaches Redis', async () => {
      const type = `test.unrouted.${randomUUID()}`;
      const e = await publish(type);
      const registry = new OutboxConsumerRegistry();
      registry.register({ name: 'other', eventTypes: [`test.other.${randomUUID()}`], enabled: true, handle: async () => undefined });
      const d = dispatcherFor(registry);
      for (let i = 0; i < 5; i++) expect(await d.dispatchOne()).toBe(false);
      const row = (await ctx.ds.query(`SELECT status, attempts, last_error, published_at FROM outbox_events WHERE id = $1`, [e.id]))[0];
      expect(row).toMatchObject({ status: 'pending', attempts: 0, last_error: null, published_at: null });
      expect(await queue.getJob(e.id)).toBeUndefined();
      // no consumers at all: the dispatcher does not even query
      expect(await dispatcherFor(new OutboxConsumerRegistry()).dispatchOne()).toBe(false);
    });

    it('it is dispatched automatically as soon as a consumer for its type exists (replay by registration)', async () => {
      const type = `test.later.${randomUUID()}`;
      const e = await publish(type);
      const registry = new OutboxConsumerRegistry();
      registry.register({ name: 'first', eventTypes: [`test.first.${randomUUID()}`], enabled: false, handle: async () => undefined });
      expect(await dispatcherFor(registry).dispatchOne()).toBe(false);
      registry.register({ name: 'late', eventTypes: [type], enabled: false, handle: async () => undefined });
      expect(await dispatcherFor(registry).dispatchOne()).toBe(true);
      expect((await ctx.ds.query(`SELECT status FROM outbox_events WHERE id = $1`, [e.id]))[0].status).toBe('published');
      const job = await queue.getJob(e.id);
      expect(job).toBeDefined();
      await job!.remove().catch(() => undefined);
    });

    it('Redis copies are always bounded (no unbounded retention for any event type) and the job id equals the event id', async () => {
      const type = `test.bounded.${randomUUID()}`;
      const e = await publish(type);
      const registry = new OutboxConsumerRegistry();
      registry.register({ name: 'b', eventTypes: [type], enabled: false, handle: async () => undefined });
      await dispatcherFor(registry).dispatchOne();
      const job = (await queue.getJob(e.id))!;
      expect(job.id).toBe(e.id);
      expect(job.opts.removeOnComplete).toEqual({ age: 86400, count: 1000 });
      expect(job.opts.removeOnFail).toEqual({ age: 604800, count: 5000 });
      // a replay after a crash between queue.add and the status update cannot create a second job
      await ctx.ds.query(`UPDATE outbox_events SET status = 'pending', published_at = NULL WHERE id = $1`, [e.id]);
      expect(await dispatcherFor(registry).dispatchOne(e.id)).toBe(true);
      expect((await queue.getJobs(['waiting', 'delayed', 'active', 'completed', 'failed'])).filter((j) => j.id === e.id)).toHaveLength(1);
      await job.remove().catch(() => undefined);
    });

    it('the worker hands a job to its consumer and never completes a job nobody handles', async () => {
      const registry = ctx.app.get(OutboxConsumerRegistry);
      const type = `test.handled.${randomUUID()}`;
      const handled: string[] = [];
      registry.register({ name: `t-${type}`, eventTypes: [type], enabled: true, handle: async (job: Job<OutboxJobData>) => { handled.push(job.data.eventId); } });
      const e = await publish(type);
      const router = new OutboxRouter(registry, ctx.app.get(ConfigService)); // the app's own router runs no worker when the mail worker is off
      router.onApplicationBootstrap();
      // dispatch OUR event by id: the scheduled dispatcher takes the oldest routed event first, and earlier suites leave a backlog of pending
      // authentication mail events (the mail worker is off in tests) that can exceed any fixed loop bound
      expect(await ctx.app.get(OutboxDispatcher).dispatchOne(e.id)).toBe(true);
      for (let i = 0; i < 50 && !handled.length; i++) await new Promise((r) => setTimeout(r, 100));
      expect(handled).toEqual([e.id]);
      // unroutable: explicit replay of an event no consumer declares fails visibly instead of being completed
      const orphan = await publish(`test.nobody.${randomUUID()}`);
      const fake = { data: { eventId: orphan.id, eventType: orphan.eventType, payload: {} }, name: orphan.eventType, attemptsMade: 0 } as unknown as Job<OutboxJobData>;
      await expect(router.route(fake)).rejects.toBeInstanceOf(UnroutableOutboxEventError);
      // a consumer that is declared but not enabled in this process also refuses (it must not be swallowed here)
      const t2 = `test.disabled.${randomUUID()}`;
      registry.register({ name: `d-${t2}`, eventTypes: [t2], enabled: false, handle: async () => undefined });
      await expect(router.route({ data: { eventId: 'x', eventType: t2, payload: {} }, name: t2, attemptsMade: 0 } as unknown as Job<OutboxJobData>)).rejects.toBeInstanceOf(UnroutableOutboxEventError);
      await router.onModuleDestroy();
    });

    it('two consumers cannot claim the same event type', () => {
      const r = new OutboxConsumerRegistry();
      r.register({ name: 'a', eventTypes: ['x.y'], enabled: true, handle: async () => undefined });
      expect(() => r.register({ name: 'b', eventTypes: ['x.y'], enabled: true, handle: async () => undefined })).toThrow(/already has consumer a/);
      expect(() => r.register({ name: 'a', eventTypes: ['x.y', 'x.z'], enabled: true, handle: async () => undefined })).not.toThrow();
    });

    it('the routed lookup is served by a partial index, not a scan of the unrouted backlog', async () => {
      const idx = await ctx.ds.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'idx_outbox_pending_type'`);
      expect(idx[0].indexdef).toMatch(/\(event_type, created_at\) WHERE \(\(status\)::text = 'pending'::text\)/);
    });

    it('the authentication mail events are routed (so the scheduler publishes them) and customer events are not yet', () => {
      const routed = ctx.app.get(OutboxConsumerRegistry).routedTypes();
      expect(routed).toEqual(expect.arrayContaining(['auth.email.email_verification', 'auth.email.password_reset', 'auth.email.email_change_confirm']));
      expect(routed.filter((t) => t.startsWith('customer.'))).toEqual([]);
    });
  });
});
