import './env-queue';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import { TestCtx, createAuthApp } from '../support/auth-app';
import { QueueNames } from '../../src/jobs/queues/queue-names';
import { DeliveryQueue } from '../../src/modules/notifications/delivery/delivery-queue.service';
import { RecoveryService } from '../../src/modules/notifications/delivery/recovery.service';
import { DeliveryService } from '../../src/modules/notifications/delivery/delivery.service';
import { NotificationsConfig } from '../../src/modules/notifications/notifications.config';
import { bookingFor, customer, drain, ensureAllTemplates, mock, notifications, optIn, outbox, q, registerPushDevice } from './support';

/** Phase 17: PostgreSQL is the truth, Redis/BullMQ is only the transport. Real Redis, isolated key prefix, mock provider. */
describe('notification queues on real Redis (Phase 17)', () => {
  let ctx: TestCtx; let dq: DeliveryQueue; let recovery: RecoveryService; let cfgSvc: ConfigService;
  beforeAll(async () => { ctx = await createAuthApp(); dq = ctx.app.get(DeliveryQueue); recovery = ctx.app.get(RecoveryService); cfgSvc = ctx.app.get(ConfigService); await ensureAllTemplates(ctx); });
  afterAll(async () => {
    const qs = new Queue(QueueNames.NOTIFICATIONS_PUSH, { prefix: cfgSvc.get('QUEUE_PREFIX'), connection: { host: cfgSvc.getOrThrow('REDIS_HOST'), port: Number(cfgSvc.get('REDIS_PORT', 6380)) } });
    await qs.obliterate({ force: true }).catch(() => undefined); await qs.close(); // only this suite's own queue under its own prefix
    await ctx.close();
  });

  const workers = () => (dq as any).workers as { close(): Promise<void> }[];
  const stopWorkers = async () => { await Promise.all(workers().map((w) => w.close())); workers().length = 0; };
  /** a committed push notification whose job never reached (or was lost from) Redis: workers are paused while it is created and the waiting jobs removed */
  async function pushRow(): Promise<string> {
    await stopWorkers();
    try { return await create(); } finally { await (dq as any).queues.push.drain(true); dq.onModuleInit(); }
  }
  async function create(): Promise<string> {
    const c = await customer(ctx); await optIn(ctx, c.userId, 'push'); await registerPushDevice(ctx, c);
    const b = await bookingFor(ctx, c); await outbox(ctx, 'booking.cancelled', 'booking', b.bookingId, { bookingNumber: b.bookingNumber }); await drain(ctx);
    return (await notifications(ctx, c.userId, `AND channel = 'push'`))[0].id;
  }
  const status = async (id: string) => (await q(ctx, `SELECT status, attempt_count, last_error_code FROM notifications WHERE id = $1`, [id]))[0];
  async function until(id: string, want: string, ms = 20000) {
    const end = Date.now() + ms; let s = await status(id);
    while (s.status !== want && Date.now() < end) { await new Promise((r) => setTimeout(r, 150)); s = await status(id); }
    return s;
  }
  const sentCount = (id: string) => mock(ctx, 'push').sent.filter((s) => s.notificationId === id).length;

  it('publishes a job and the running worker sends it exactly once', async () => {
    const id = await pushRow();
    expect(await dq.enqueue(id, 'push', 1)).toBe(true);
    expect((await until(id, 'sent')).status).toBe('sent');
    expect(sentCount(id)).toBe(1);
  });

  it('collapses duplicate publications of the same attempt, and a replay after completion sends nothing more', async () => {
    const id = await pushRow();
    await Promise.all([dq.enqueue(id, 'push', 1), dq.enqueue(id, 'push', 1), dq.enqueue(id, 'push', 1)]);
    await until(id, 'sent'); await dq.enqueue(id, 'push', 2); await dq.enqueue(id, 'push', 3); // distinct job ids: the database claim is the guard
    await new Promise((r) => setTimeout(r, 1500));
    expect(sentCount(id)).toBe(1); expect((await status(id)).attempt_count).toBe(1);
  });

  it('reports a failed publication (Redis unreachable) without throwing, and the row stays pending for recovery', async () => {
    const id = await pushRow();
    const dead = new Queue('dead', { connection: { host: '127.0.0.1', port: 1, maxRetriesPerRequest: 1, enableOfflineQueue: false, retryStrategy: () => null } }); dead.on('error', () => undefined);
    const broken = new DeliveryQueue(dead, dead, dead, dead, ctx.app.get(NotificationsConfig), cfgSvc, ctx.app.get(DeliveryService));
    expect(await broken.enqueue(id, 'push', 1)).toBe(false);
    expect(await broken.counts()).toEqual({ push: null, email: null, sms: null, whatsapp: null });
    await dead.close().catch(() => undefined);
    expect(['pending', 'queued']).toContain((await status(id)).status); // committed work is not lost
    expect(sentCount(id)).toBe(0);
  });

  it('recovers pending work that never reached Redis, via the sweep, and a second sweep does not double send', async () => {
    const id = await pushRow();
    const r1 = await recovery.sweep(); expect(r1.republished).toBeGreaterThanOrEqual(1);
    await recovery.sweep(); await recovery.sweep();
    expect((await until(id, 'sent')).status).toBe('sent');
    await new Promise((r) => setTimeout(r, 1000));
    expect(sentCount(id)).toBe(1);
  });

  it('schedules a delayed retry through the worker after a temporary failure and then succeeds', async () => {
    const id = await pushRow(); mock(ctx, 'push').script.set(id, [{ kind: 'retryable', code: 'BUSY' }]);
    await dq.enqueue(id, 'push', 1);
    const mid = await until(id, 'retry_scheduled', 8000); expect(mid.status).toBe('retry_scheduled');
    expect((await q(ctx, `SELECT next_attempt_at > now() AS future FROM notifications WHERE id = $1`, [id]))[0].future).toBe(true);
    expect((await until(id, 'sent', 20000)).status).toBe('sent');
    expect((await status(id)).attempt_count).toBe(2);
    expect(sentCount(id)).toBe(1); // the failed attempt never reached a recipient
  }, 40000);

  it('stops after the bounded number of attempts and keeps the failure visible', async () => {
    const id = await pushRow(); mock(ctx, 'push').script.set(id, [{ kind: 'retryable', code: 'DOWN' }, { kind: 'retryable', code: 'DOWN' }, { kind: 'retryable', code: 'DOWN' }, { kind: 'retryable', code: 'DOWN' }]);
    await dq.enqueue(id, 'push', 1);
    const s = await until(id, 'failed', 30000);
    expect(s).toMatchObject({ status: 'failed', attempt_count: 3, last_error_code: 'DOWN_EXHAUSTED' });
    expect(sentCount(id)).toBe(0);
    await dq.enqueue(id, 'push', 9); await new Promise((r) => setTimeout(r, 1000));
    expect((await status(id)).attempt_count).toBe(3); // a stray job cannot revive it
  }, 45000);

  it('does not blindly retry a permanent failure', async () => {
    const id = await pushRow(); mock(ctx, 'push').script.set(id, [{ kind: 'permanent', code: 'REJECTED' }]);
    await dq.enqueue(id, 'push', 1);
    expect(await until(id, 'failed')).toMatchObject({ status: 'failed', attempt_count: 1 });
  });

  it('survives a worker restart: a job published while no worker runs is processed once workers return', async () => {
    const id = await pushRow();
    await stopWorkers(); // the process "died"
    await dq.enqueue(id, 'push', 1); await new Promise((r) => setTimeout(r, 800));
    expect(['pending', 'queued']).toContain((await status(id)).status); expect(sentCount(id)).toBe(0);
    dq.onModuleInit(); // a new process starts its workers
    expect((await until(id, 'sent')).status).toBe('sent'); expect(sentCount(id)).toBe(1);
  }, 40000);

  it('turns an expired lease (a worker that died around the provider call) into delivery_unknown and never auto-resends it', async () => {
    const id = await pushRow();
    await q(ctx, `UPDATE notifications SET status = 'processing', attempt_count = 1, locked_until = now() - interval '5 seconds' WHERE id = $1`, [id]);
    await q(ctx, `INSERT INTO notification_delivery_attempts (notification_id, attempt_number, provider, status) VALUES ($1, 1, 'mock', 'sent')`, [id]); // the provider call had started
    const r = await recovery.sweep(); expect(r.markedUnknown).toBeGreaterThanOrEqual(1);
    await recovery.sweep(); await new Promise((res) => setTimeout(res, 1000));
    expect(await status(id)).toMatchObject({ status: 'delivery_unknown', last_error_code: 'LEASE_EXPIRED' });
    expect(sentCount(id)).toBe(0);
  });

  it('does not let two workers send the same notification when jobs for different attempts race', async () => {
    const id = await pushRow();
    await Promise.all([dq.enqueue(id, 'push', 1), dq.enqueue(id, 'push', 2), dq.enqueue(id, 'push', 3), recovery.sweep()]);
    await until(id, 'sent'); await new Promise((r) => setTimeout(r, 1500));
    expect(sentCount(id)).toBe(1);
  });

  it('reports queue depth for the operations summary', async () => {
    const c = await dq.counts(); expect(Object.keys(c.push ?? {}).sort()).toEqual(['active', 'delayed', 'failed', 'waiting']);
  });
});
