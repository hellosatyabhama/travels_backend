import { generateKeyPairSync } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Client, createAuthApp, createStaff, deliverPendingMail, registerCustomer, STRONG_PASSWORD, TestCtx, uniqueEmail } from '../support/auth-app';
import { AuthMailProcessor, scrubTokens } from '../../src/modules/auth/mail/auth-mail.service';
import { JwtKeyService } from '../../src/modules/auth/tokens/jwt-key.service';
import { returnedRows } from '../../src/modules/auth/crypto/db-rows';
import { SafeTypeOrmLogger } from '../../src/database/safe-typeorm-logger';
import { OutboxDispatcher } from '../../src/infrastructure/outbox/outbox-dispatcher.service';
import { OutboxConsumerRegistry, OutboxRouter } from '../../src/infrastructure/outbox/outbox-consumers';
import { QueueNames } from '../../src/jobs/queues/queue-names';
import { AuthConfig } from '../../src/modules/auth/auth.config';
import { Mailer } from '../../src/modules/auth/mail/mailer';

const outboxFor = (ctx: TestCtx, userId: string, like = 'auth.email.%') => ctx.ds.query(`SELECT id, payload, status FROM outbox_events WHERE aggregate_id = $1 AND event_type LIKE $2 ORDER BY created_at`, [userId, like]);
const extract = (t: string) => decodeURIComponent(/token=([A-Za-z0-9_%-]+)/.exec(t)![1]);

describe('authentication email: token retention and delivery', () => {
  let ctx: TestCtx;
  beforeAll(async () => { ctx = await createAuthApp(); });
  afterAll(async () => { await ctx.close(); });

  it('stores only ciphertext before delivery and nothing after: outbox, notification, audit, API response', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    const [before] = await outboxFor(ctx, reg.userId);
    expect(before.payload.tokenCiphertext).toMatch(/^v\d+\./);
    await deliverPendingMail(ctx);
    const token = extract(ctx.mailer.sent.at(-1)!.text);
    const [after] = await outboxFor(ctx, reg.userId);
    expect(after.payload.tokenCiphertext).toBeUndefined();
    const dump = JSON.stringify([await outboxFor(ctx, reg.userId), await ctx.ds.query(`SELECT * FROM notifications WHERE user_id=$1`, [reg.userId]), await ctx.ds.query(`SELECT * FROM authentication_events WHERE user_id=$1`, [reg.userId]), reg.r.body]);
    expect(dump).not.toContain(token);
    // the authoritative record is the hash, and the token still verifies
    expect((await c.post('/auth/email/verification/confirm', { token })).status).toBe(200);
  });

  it('a newer request scrubs the superseded event; delivering it afterwards sends nothing', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    await c.post('/auth/email/verification/request', { email: reg.email });
    const events = await outboxFor(ctx, reg.userId);
    expect(events).toHaveLength(2);
    expect(events[0].payload.tokenCiphertext).toBeUndefined(); // superseded
    expect(events[1].payload.tokenCiphertext).toBeDefined();
    const sentBefore = ctx.mailer.sent.length;
    await ctx.processor.deliver(events[0].payload); // stale job
    expect(ctx.mailer.sent.length).toBe(sentBefore);
    await ctx.processor.deliver(events[1].payload);
    expect(ctx.mailer.sent.length).toBe(sentBefore + 1);
  });

  it('duplicate delivery of the same job sends one message (idempotent)', async () => {
    const reg = await registerCustomer(new Client(ctx));
    const [e] = await outboxFor(ctx, reg.userId);
    const n = ctx.mailer.sent.length;
    await ctx.processor.deliver(e.payload);
    await ctx.processor.deliver(e.payload);
    expect(ctx.mailer.sent.length).toBe(n + 1);
  });

  it('expired tokens are never mailed: notification cancelled and ciphertext scrubbed', async () => {
    const reg = await registerCustomer(new Client(ctx));
    const [e] = await outboxFor(ctx, reg.userId);
    const n = ctx.mailer.sent.length;
    await ctx.processor.deliver({ ...e.payload, expiresAt: new Date(Date.now() - 1000).toISOString() });
    expect(ctx.mailer.sent.length).toBe(n);
    expect((await ctx.ds.query(`SELECT status FROM notifications WHERE user_id=$1`, [reg.userId]))[0].status).toBe('cancelled');
    expect((await outboxFor(ctx, reg.userId))[0].payload.tokenCiphertext).toBeUndefined();
  });

  it('a token for a changed email address is not mailed to the new address', async () => {
    const reg = await registerCustomer(new Client(ctx));
    const [e] = await outboxFor(ctx, reg.userId);
    await ctx.ds.query(`UPDATE users SET email = $2 WHERE id = $1`, [reg.userId, uniqueEmail('moved')]);
    const n = ctx.mailer.sent.length;
    await ctx.processor.deliver(e.payload);
    expect(ctx.mailer.sent.length).toBe(n);
  });

  it('links use the configured base URL, never the request Host / X-Forwarded-Host (no reset-link injection)', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c, {});
    await deliverPendingMail(ctx);
    const staff = await createStaff(ctx, 'SUPPORT');
    for (const email of [reg.email, staff.email]) {
      await ctx.app.inject({ method: 'POST', url: '/v1/auth/email/verification/request', headers: { 'content-type': 'application/json', host: 'evil.example', 'x-forwarded-host': 'evil.example', 'x-forwarded-for': c.ip, origin: 'https://evil.example' }, payload: JSON.stringify({ email }) });
    }
    await ctx.ds.query(`UPDATE users SET email_verified_at = now() WHERE id = $1`, [reg.userId]);
    await ctx.app.inject({ method: 'POST', url: '/v1/auth/password/forgot', headers: { 'content-type': 'application/json', host: 'evil.example', 'x-forwarded-host': 'evil.example', 'x-forwarded-for': c.ip }, payload: JSON.stringify({ email: reg.email }) });
    const before = ctx.mailer.sent.length;
    await deliverPendingMail(ctx);
    const mails = ctx.mailer.sent.slice(before);
    expect(mails.length).toBeGreaterThan(0);
    for (const m of mails) {
      expect(m.text).not.toContain('evil.example');
      expect(m.text).toContain(process.env.AUTH_EMAIL_LINK_BASE_URL);
    }
  });

  it('BullMQ job: token ciphertext is scrubbed after success and after the final failed attempt; provider errors are not leaked', async () => {
    const reg = await registerCustomer(new Client(ctx));
    const [e] = await outboxFor(ctx, reg.userId);
    const mk = (attemptsMade: number) => {
      const job: any = { data: { eventType: 'auth.email.email_verification', payload: { ...e.payload } }, attemptsMade, opts: { attempts: 3 }, updateData: jest.fn(async (d: any) => { job.data = d; }) };
      return job;
    };
    const failing = jest.spyOn(ctx.mailer, 'send').mockRejectedValue(new Error('550 5.1.1 <victim@example.test> rejected'));
    const first = mk(0);
    await expect(ctx.processor.process(first)).rejects.toThrow(/^mail delivery failed$/);
    expect(first.updateData).not.toHaveBeenCalled(); // retries still need the ciphertext
    const last = mk(2);
    await expect(ctx.processor.process(last)).rejects.toThrow(/^mail delivery failed$/);
    expect(last.data.payload.tokenCiphertext).toBeUndefined();
    failing.mockRestore();
    const ok = mk(0);
    await ctx.processor.process(ok);
    expect(ok.data.payload.tokenCiphertext).toBeUndefined();
    expect(ctx.mailer.sent.at(-1)!.to).toBe(reg.email);
    // a job of another module is never completed silently: it fails visibly instead
    await expect(ctx.processor.process({ data: { eventType: 'test.other', payload: {} }, attemptsMade: 0, opts: {}, updateData: jest.fn() } as never)).rejects.toThrow(/no enabled outbox consumer/);
  });

  it('auth email jobs get bounded retention in Redis (removeOnComplete/removeOnFail)', async () => {
    const reg = await registerCustomer(new Client(ctx));
    const [e] = await outboxFor(ctx, reg.userId);
    const dispatcher = ctx.app.get(OutboxDispatcher);
    expect(await dispatcher.dispatchOne(e.id)).toBe(true);
    const queue = ctx.app.get<Queue>(getQueueToken(QueueNames.OUTBOX));
    const job = await queue.getJob(e.id);
    expect(job).toBeDefined();
    expect(job!.opts.removeOnComplete).toEqual({ age: 3600 });
    expect(job!.opts.removeOnFail).toEqual({ age: 86400 });
    await job!.remove().catch(() => undefined);
  });

  it('the outbox worker (which now runs the mail consumer) uses its own Redis connection, starts and shuts down cleanly', async () => {
    const errors: string[] = [];
    const spy = jest.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { errors.push(a.join(' ')); });
    const cfg = new ConfigService({ ...process.env, AUTH_MAIL_WORKER_ENABLED: 'true' });
    const registry = new OutboxConsumerRegistry();
    new AuthMailProcessor(ctx.ds, ctx.box, ctx.app.get(Mailer), ctx.app.get(AuthConfig), cfg, registry).onModuleInit();
    expect(registry.enabledConsumers().map((c) => c.name)).toEqual(['auth-mail']);
    const router = new OutboxRouter(registry, cfg);
    router.onApplicationBootstrap();
    await new Promise((r) => setTimeout(r, 300));
    await router.onModuleDestroy();
    spy.mockRestore();
    expect(errors.filter((e) => /maxRetriesPerRequest/.test(e))).toEqual([]);
  });

  it('with the mail worker disabled the consumer is still declared (dispatch works) but no worker starts in this process', () => {
    const registry = new OutboxConsumerRegistry();
    new AuthMailProcessor(ctx.ds, ctx.box, ctx.app.get(Mailer), ctx.app.get(AuthConfig), new ConfigService({ ...process.env, AUTH_MAIL_WORKER_ENABLED: 'false' }), registry).onModuleInit();
    expect(registry.routedTypes()).toContain('auth.email.password_reset');
    expect(registry.enabledConsumers()).toEqual([]);
  });

  it('scrubTokens only touches the targeted user and event', async () => {
    const a = await registerCustomer(new Client(ctx));
    const b = await registerCustomer(new Client(ctx));
    await scrubTokens(ctx.ds, a.userId, 'auth.email.email_verification');
    expect((await outboxFor(ctx, a.userId))[0].payload.tokenCiphertext).toBeUndefined();
    expect((await outboxFor(ctx, b.userId))[0].payload.tokenCiphertext).toBeDefined();
  });
});

describe('regression: corrected defects', () => {
  it('returnedRows normalises the TypeORM UPDATE/DELETE ... RETURNING shape and leaves SELECT/INSERT results alone', () => {
    expect(returnedRows([[{ id: 1 }, { id: 2 }], 2])).toEqual([{ id: 1 }, { id: 2 }]);
    expect(returnedRows([[], 0])).toEqual([]);
    expect(returnedRows([{ id: 1 }])).toEqual([{ id: 1 }]);
    expect(returnedRows([{ id: 1 }, { id: 2 }])).toEqual([{ id: 1 }, { id: 2 }]);
    expect(returnedRows(undefined)).toEqual([]);
  });

  it('every UPDATE/DELETE ... RETURNING in application code is wrapped by returnedRows (static check)', () => {
    const files: string[] = [];
    const walk = (d: string) => readdirSync(d).forEach((f) => { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : /\.ts$/.test(p) && !/\.spec\.ts$/.test(p) && files.push(p); });
    walk(join(__dirname, '..', '..', 'src'));
    walk(join(__dirname, '..', '..', 'scripts', 'admin'));
    const offenders: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(/`\s*(UPDATE|DELETE)\b[^`]*?RETURNING[^`]*`/gi)) {
        const prefix = src.slice(Math.max(0, m.index! - 120), m.index!);
        if (!/returnedRows(<[^>]*>)?\(\s*await [\w.]+\.query\(\s*$/.test(prefix)) offenders.push(`${f}: ${m[0].slice(0, 60)}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the TypeORM logger never prints bound parameters, credentials or addresses', () => {
    const lines: string[] = [];
    const spies = [jest.spyOn(Logger.prototype, 'error'), jest.spyOn(Logger.prototype, 'warn')].map((sp) => sp.mockImplementation(((...a: unknown[]) => { lines.push(a.join(' ')); }) as never));
    const logger = new SafeTypeOrmLogger();
    logger.logQueryError(new Error('duplicate key value violates unique constraint "uq_users_email_live"'), 'INSERT INTO users (email) VALUES ($1)', ['victim@example.test', '$argon2id$secret']);
    logger.logQuerySlow(5000, 'SELECT * FROM users WHERE email = $1', ['victim@example.test']);
    spies.forEach((sp) => sp.mockRestore());
    const out = lines.join('');
    expect(out).toContain('uq_users_email_live');
    expect(out).not.toMatch(/victim@example\.test|argon2id/);
  });

  it('invalid or weak JWT key material fails at startup, in every environment', () => {
    const cfg = (v: Record<string, string>) => new ConfigService({ NODE_ENV: 'production', ...v });
    expect(() => new JwtKeyService(cfg({}))).toThrow(/JWT_PRIVATE_KEY is required/);
    expect(() => new JwtKeyService(cfg({ JWT_PRIVATE_KEY: 'garbage' }))).toThrow();
    const weak = generateKeyPairSync('rsa', { modulusLength: 1024, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    expect(() => new JwtKeyService(cfg({ JWT_PRIVATE_KEY: weak.privateKey, JWT_PUBLIC_KEY: weak.publicKey }))).toThrow(/2048/);
    const a = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    const b = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    expect(() => new JwtKeyService(cfg({ JWT_PRIVATE_KEY: a.privateKey, JWT_PUBLIC_KEY: b.publicKey, JWT_KEY_ID: 'k' }))).toThrow(/does not match/);
    const ok = new JwtKeyService(cfg({ JWT_PRIVATE_KEY: Buffer.from(a.privateKey).toString('base64'), JWT_PUBLIC_KEY: a.publicKey, JWT_KEY_ID: 'k1' }));
    expect(ok.keyId).toBe('k1');
  });

  it('error messages stay generic: no email, hash, token or SQL in 4xx/5xx bodies of failing auth calls', async () => {
    const ctx = await createAuthApp();
    try {
      const c = new Client(ctx);
      const reg = await registerCustomer(c);
      const bodies = await Promise.all([
        c.post('/auth/login', { identifier: reg.email, password: 'wrong wrong wrong wrong' }),
        c.post('/auth/customer/register', { displayName: 'x', email: reg.email, password: STRONG_PASSWORD }),
        c.post('/auth/password/reset', { token: 'x'.repeat(40), newPassword: STRONG_PASSWORD }),
        c.post('/auth/email/verification/confirm', { token: 'y'.repeat(40) }),
        c.post('/auth/refresh', { refreshToken: 'z'.repeat(43) }),
      ]);
      for (const r of bodies) {
        expect(r.status).toBeGreaterThanOrEqual(400);
        expect(JSON.stringify(r.body)).not.toMatch(new RegExp(`${reg.email}|argon2|SELECT|constraint|uq_|stack`, 'i'));
      }
    } finally { await ctx.close(); }
  });
});

describe('web transport security', () => {
  it('cookie refresh needs Origin in CORS_ORIGINS and X-CSRF-Protection; body-token (mobile) calls need neither; cookie logout is CSRF-checked too', async () => {
    const ctx = await createAuthApp();
    try {
      const c = new Client(ctx);
      const r = await c.post('/auth/customer/register', { displayName: 'W', email: uniqueEmail('w'), password: STRONG_PASSWORD, device: { platform: 'web' } });
      const raw = /sb_rt=([^;]+)/.exec(String(r.headers['set-cookie']))![1];
      const jar = { cookie: `sb_rt=${raw}` };
      expect((await c.call('POST', '/auth/refresh', { body: {}, headers: { ...jar, origin: 'https://admin.example.test' } })).status).toBe(403); // header missing
      expect((await c.call('POST', '/auth/refresh', { body: {}, headers: { ...jar, 'x-csrf-protection': '1', origin: 'https://admin.example.test.evil.io' } })).status).toBe(403);
      expect((await c.call('POST', '/auth/refresh', { body: {}, headers: { ...jar, 'x-csrf-protection': '1', origin: 'null' } })).status).toBe(403);
      const lo = await c.call('POST', '/auth/logout', { body: {}, headers: jar }); // forged logout: 200 but nothing revoked
      expect(lo.status).toBe(200);
      expect((await c.call('POST', '/auth/refresh', { body: {}, headers: { ...jar, 'x-csrf-protection': '1', origin: 'https://admin.example.test' } })).status).toBe(200);
      const cookie = String(r.headers['set-cookie']);
      expect(cookie).toMatch(/HttpOnly/);
      expect(cookie).toMatch(/SameSite=Strict/);
      expect(cookie).toMatch(/Path=\/v1\/auth/);
    } finally { await ctx.close(); }
  });
});
