import { Test } from '@nestjs/testing';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { randomBytes, randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { generateSync } from 'otplib';
import { AppModule } from '../../src/app.module';
import { ProbeModule } from './probe.module';
import { AuthConfig } from '../../src/modules/auth/auth.config';
import { ConfigService } from '@nestjs/config';
import { configureApp } from '../../src/bootstrap/configure-app';
import { GoogleIdentityClaims, GoogleIdentityVerifier } from '../../src/modules/auth/google/google-verifier';
import { CaptureMailer, Mailer } from '../../src/modules/auth/mail/mailer';
import { AuthMailProcessor } from '../../src/modules/auth/mail/auth-mail.service';
import { OutboxDispatcher } from '../../src/infrastructure/outbox/outbox-dispatcher.service';
import { PasswordService } from '../../src/modules/auth/password/password.service';
import { SecretBoxService } from '../../src/modules/auth/crypto/secret-box.service';

/** Test double: tokens are looked up, never decoded. Unknown/failed tokens behave like a rejected Google credential. */
export class FakeGoogleVerifier extends GoogleIdentityVerifier {
  private readonly tokens = new Map<string, GoogleIdentityClaims | Error>();
  issue(claims: Partial<GoogleIdentityClaims> & { subject: string }): string {
    const token = `fake-google-${randomBytes(12).toString('hex')}`;
    this.tokens.set(token, { email: null, emailVerified: true, name: 'Google User', clientKind: 'web', ...claims });
    return token;
  }
  reject(reason: string): string {
    const token = `fake-google-${randomBytes(12).toString('hex')}`;
    this.tokens.set(token, new Error(reason));
    return token;
  }
  async verify(idToken: string): Promise<GoogleIdentityClaims> {
    const v = this.tokens.get(idToken);
    if (!v || v instanceof Error) throw v ?? new Error('unknown token');
    return v;
  }
}

export interface TestCtx {
  app: NestFastifyApplication;
  ds: DataSource;
  google: FakeGoogleVerifier;
  mailer: CaptureMailer;
  processor: AuthMailProcessor;
  passwords: PasswordService;
  box: SecretBoxService;
  close(): Promise<void>;
}

export interface AppOptions {
  trustProxy?: boolean;
  /** Overrides AuthConfig fields (e.g. googleEnabled) and rate-limit policies for one suite. */
  config?: Record<string, unknown>;
  rateLimits?: Record<string, [number, number]>;
  customize?: (b: ReturnType<typeof Test.createTestingModule>) => ReturnType<typeof Test.createTestingModule>;
}

export async function createAuthApp(options: AppOptions = {}): Promise<TestCtx> {
  const google = new FakeGoogleVerifier();
  const mailer = new CaptureMailer();
  let builder = Test.createTestingModule({ imports: [AppModule, ProbeModule] }).overrideProvider(GoogleIdentityVerifier).useValue(google).overrideProvider(Mailer).useValue(mailer);
  if (options.config || options.rateLimits) {
    builder = builder.overrideProvider(AuthConfig).useFactory({
      inject: [ConfigService],
      factory: (c: ConfigService) => {
        const cfg = new AuthConfig(c) as any;
        Object.assign(cfg, options.config ?? {});
        const orig = cfg.rateLimit.bind(cfg);
        cfg.rateLimit = (n: string) => {
          const o = options.rateLimits?.[n];
          return o ? { limit: o[0], windowSeconds: o[1] } : orig(n);
        };
        return cfg as AuthConfig;
      },
    });
  }
  if (options.customize) builder = options.customize(builder);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter({ trustProxy: options.trustProxy ?? true }));
  await configureApp(app);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return {
    app, google, mailer,
    ds: app.get(DataSource),
    processor: app.get(AuthMailProcessor),
    passwords: app.get(PasswordService),
    box: app.get(SecretBoxService),
    // bounded shutdown: a hung close (an unreleased connection, a stuck worker) fails the suite after 30 s with a named error instead of stalling the run (no forceExit)
    close: async () => {
      let timer: NodeJS.Timeout | undefined;
      try { await Promise.race([app.close(), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('TEST_TEARDOWN_TIMEOUT: app.close() did not finish within 30 s')), 30_000); })]); } finally { if (timer) clearTimeout(timer); }
    },
  };
}

export const uniqueIp = () => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`;
export const uniqueEmail = (p = 'user') => `${p}-${randomUUID().slice(0, 8)}@example.test`;
export const uniqueMobile = () => `+9199${Math.floor(10000000 + Math.random() * 89999999)}`;
export const STRONG_PASSWORD = 'correct horse battery staple 42';
export const device = (platform: 'android' | 'ios' | 'web' | 'other' = 'android') => ({ deviceId: `dev-${randomUUID().slice(0, 12)}`, deviceName: 'Test Device', platform });

export interface Resp<T = any> { status: number; body: any; data: T; headers: Record<string, any>; }

export class Client {
  constructor(private readonly ctx: TestCtx, public ip = uniqueIp()) {}

  async call(method: 'GET' | 'POST' | 'DELETE' | 'PUT' | 'PATCH', url: string, opts: { body?: unknown; token?: string; headers?: Record<string, string> } = {}): Promise<Resp> {
    const res = await this.ctx.app.inject({
      method, url: `/v1${url}`,
      headers: { 'x-forwarded-for': this.ip, ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(opts.headers ?? {}) },
      payload: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    let body: any = null;
    try { body = res.json(); } catch { body = res.body; }
    return { status: res.statusCode, body, data: body?.data, headers: res.headers };
  }
  post = (url: string, body?: unknown, token?: string, headers?: Record<string, string>) => this.call('POST', url, { body: body ?? {}, token, headers });
  get = (url: string, token?: string) => this.call('GET', url, { token });
  del = (url: string, token?: string, body?: unknown) => this.call('DELETE', url, { token, body });
}

export async function registerCustomer(c: Client, over: Record<string, unknown> = {}) {
  const email = uniqueEmail('cust');
  const password = STRONG_PASSWORD;
  const r = await c.post('/auth/customer/register', { displayName: 'Test Customer', email, password, device: device(), ...over });
  return { r, email, password, access: r.data?.tokens?.accessToken as string, refresh: r.data?.tokens?.refreshToken as string, userId: r.data?.user?.id as string };
}

export async function registerDriver(c: Client, over: Record<string, unknown> = {}) {
  const email = uniqueEmail('drv');
  const r = await c.post('/auth/driver/register', { displayName: 'Test Driver', email, password: STRONG_PASSWORD, device: device(), ...over });
  return { r, email, password: STRONG_PASSWORD, access: r.data?.tokens?.accessToken as string, refresh: r.data?.tokens?.refreshToken as string, userId: r.data?.user?.id as string };
}

/** Creates a staff user directly (admin provisioning is CLI-only): verified email, password, role. */
export async function createStaff(ctx: TestCtx, roleCode = 'SUPER_ADMIN', over: { emailVerified?: boolean } = {}) {
  const email = uniqueEmail('staff');
  const hash = await ctx.passwords.hashValidated(STRONG_PASSWORD);
  const u = (await ctx.ds.query(`INSERT INTO users (account_type, status, display_name, email, email_verified_at, provisioning_source) VALUES ('staff','active','Staff Test',$1,$2,'admin_provisioned') RETURNING id`, [email, over.emailVerified === false ? null : new Date()]))[0];
  await ctx.ds.query(`INSERT INTO user_credentials (user_id, password_hash, password_algorithm) VALUES ($1,$2,'argon2id')`, [u.id, hash]);
  await ctx.ds.query(`INSERT INTO auth_identities (user_id, provider, provider_subject, status) VALUES ($1,'email_password',$2,'active')`, [u.id, email]);
  await ctx.ds.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE code = $2`, [u.id, roleCode]);
  return { userId: u.id as string, email, password: STRONG_PASSWORD };
}

/** Full staff sign-in including first-time TOTP enrolment. Returns tokens + the TOTP secret for later codes. */
export async function staffLogin(ctx: TestCtx, c: Client, staff: { email: string; password: string }, secret?: string) {
  const l = await c.post('/auth/login', { identifier: staff.email, password: staff.password, device: device('web') });
  if (l.data?.status === 'mfa_enrollment_required') {
    const setup = await c.post('/auth/mfa/totp/setup', {}, l.data.enrollmentToken);
    const code = generateSync({ secret: setup.data.secret });
    const done = await c.post('/auth/mfa/totp/confirm', { code }, l.data.enrollmentToken);
    return { access: done.data?.tokens?.accessToken as string, refresh: done.data?.tokens?.refreshToken as string, secret: setup.data.secret as string, recoveryCodes: done.data?.recoveryCodes as string[], done, l, challenge: '' };
  }
  return { access: '', refresh: '', secret: secret ?? '', recoveryCodes: [] as string[], done: null as unknown as Resp, l, challenge: l.data?.challengeToken as string };
}

/** Next valid TOTP code that is NOT the current accepted step (waits for the next 30 s step when needed). */
export function totp(secret: string, stepOffset = 0): string {
  return generateSync({ secret, epoch: Math.floor(Date.now() / 1000) + stepOffset * 30 });
}

/** Drains pending auth emails: dispatches nothing to BullMQ, delivers synchronously from the outbox payload. */
export async function deliverPendingMail(ctx: TestCtx): Promise<void> {
  const events = await ctx.ds.query(`SELECT id, payload FROM outbox_events WHERE event_type LIKE 'auth.email.%' AND status = 'pending' ORDER BY created_at`);
  for (const e of events) {
    await ctx.processor.deliver(e.payload);
    await ctx.ds.query(`UPDATE outbox_events SET status = 'published', published_at = now() WHERE id = $1`, [e.id]);
  }
}

export function extractToken(text: string): string {
  const m = /[?&]token=([A-Za-z0-9_%-]+)/.exec(text) ?? /(?:code|Code): ([A-Za-z0-9_-]+)/.exec(text);
  if (!m) throw new Error('no token in mail');
  return decodeURIComponent(m[1]);
}
void OutboxDispatcher;

/** A valid code for "now" after clearing replay state (tests only; production never resets the accepted step). */
export async function freshTotp(ctx: TestCtx, userId: string, secret: string): Promise<string> {
  await ctx.ds.query(`UPDATE user_mfa SET last_accepted_time_step = NULL WHERE user_id = $1`, [userId]);
  return totp(secret);
}
