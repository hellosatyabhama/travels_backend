import './env';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { TestCtx, createAuthApp } from '../support/auth-app';

/** Phase 17 contract over the GENERATED OpenAPI document: what is documented, what it requires, and what it must never offer. */
describe('OpenAPI contract of notifications (Phase 17)', () => {
  let ctx: TestCtx; let doc: any;
  beforeAll(async () => { ctx = await createAuthApp(); doc = SwaggerModule.createDocument(ctx.app, new DocumentBuilder().setTitle('t').setVersion('1').addBearerAuth().build()); });
  afterAll(async () => { await ctx.close(); });

  // method, path, required permission (null = any authenticated account, own data only), step-up
  const E: Array<[string, string, string | null, boolean]> = [
    ['get', '/notifications', null, false], ['get', '/notifications/unread-count', null, false], ['post', '/notifications/read-all', null, false],
    ['get', '/notifications/preferences', null, false], ['put', '/notifications/preferences', null, false],
    ['get', '/notifications/devices', null, false], ['post', '/notifications/devices', null, false], ['put', '/notifications/devices/{id}/token', null, false], ['delete', '/notifications/devices/{id}', null, false],
    ['get', '/notifications/{id}', null, false], ['post', '/notifications/{id}/read', null, false],
    ['get', '/admin/notifications', 'notifications:read', false], ['get', '/admin/notifications/summary', 'notifications:read', false], ['get', '/admin/notifications/providers', 'notifications:providers_read', false],
    ['get', '/admin/notifications/templates', 'notifications:read', false], ['get', '/admin/notifications/templates/{id}', 'notifications:read', false],
    ['post', '/admin/notifications/templates/{id}/preview', 'notifications:manage_templates', false], ['post', '/admin/notifications/templates/{id}/versions', 'notifications:manage_templates', false],
    ['patch', '/admin/notifications/template-versions/{versionId}', 'notifications:manage_templates', false],
    ['post', '/admin/notifications/template-versions/{versionId}/publish', 'notifications:publish_templates', true], ['post', '/admin/notifications/template-versions/{versionId}/retire', 'notifications:publish_templates', true],
    ['get', '/admin/notifications/{id}', 'notifications:read', false], ['post', '/admin/notifications/{id}/retry', 'notifications:retry', true],
  ];
  const op = (m: string, p: string) => doc.paths[`/v1${p}`]?.[m] ?? doc.paths[p]?.[m];
  const all = () => Object.entries<any>(doc.paths).filter(([p]) => !p.startsWith('/v1/probe')).flatMap(([p, ops]) => Object.keys(ops).filter((m) => ['get', 'post', 'put', 'patch', 'delete'].includes(m)).map((m) => `${m} ${p.replace(/^\/v1/, '')}`));

  it('counts every operation of the application (real document)', () => {
    const paths = Object.keys(doc.paths).filter((p) => !p.startsWith('/v1/probe')).length;
    // eslint-disable-next-line no-console
    console.log(`OPENAPI paths=${paths} operations=${all().length} notifications=${all().filter((k) => /\/notifications/.test(k)).length}`);
    expect(E).toHaveLength(23);
    expect(all().filter((k) => /\/notifications/.test(k)).sort()).toEqual(E.map(([m, p]) => `${m} ${p}`).sort());
  });

  it('documents each operation with a summary, a tag, bearer security, a typed success response and the 401 answer', () => {
    const problems: string[] = [];
    for (const [m, p] of E) {
      const o = op(m, p); if (!o) { problems.push(`${m} ${p}: missing`); continue; }
      if (!o.summary) problems.push(`${m} ${p}: no summary`);
      if (!o.tags?.length) problems.push(`${m} ${p}: no tag`);
      if (!JSON.stringify(o.security ?? []).includes('bearer')) problems.push(`${m} ${p}: not bearer-protected`);
      if (!o.responses?.['401']) problems.push(`${m} ${p}: 401 not documented`);
      const ok = Object.entries<any>(o.responses ?? {}).find(([c]) => /^2/.test(c));
      if (!ok) problems.push(`${m} ${p}: no success response`);
      else if (ok[0] !== '204' && !(() => { const sch = ok[1].content?.['application/json']?.schema; return sch && (sch.$ref || sch.type || sch.allOf); })()) problems.push(`${m} ${p}: success response has no schema`);
    }
    expect(problems).toEqual([]);
  });

  it('documents the permission, step-up and 403 of every administrative operation, and no permission on the self-service ones', () => {
    const problems: string[] = [];
    for (const [m, p, perm, stepUp] of E) {
      const o = op(m, p); if (!o) continue;
      if ((o['x-required-permission'] === 'authenticated (own data only)' ? null : (o['x-required-permission'] ?? null)) !== perm) problems.push(`${m} ${p}: permission ${o['x-required-permission']} != ${perm}`);
      if (Boolean(o['x-step-up']) !== stepUp) problems.push(`${m} ${p}: step-up flag ${o['x-step-up']}`);
      if (perm && !o.responses?.['403']) problems.push(`${m} ${p}: 403 not documented`);
    }
    expect(problems).toEqual([]);
  });

  it('exposes only the safe fields of the inbox, devices and provider status, and never a token, recipient address or credential', () => {
    const props = (n: string) => Object.keys(doc.components.schemas[n]?.properties ?? {}).sort();
    expect(props('InboxItemDto')).toEqual(['action', 'category', 'createdAt', 'id', 'message', 'read', 'readAt', 'title']);
    expect(props('PushDeviceDto')).toEqual(['appVersion', 'createdAt', 'current', 'deviceId', 'id', 'lastSeenAt', 'platform', 'provider']);
    expect(props('ProviderStatusDto')).toEqual(['channel', 'configured', 'enabled', 'provider', 'workerEnabled']);
    const text = JSON.stringify(Object.fromEntries(Object.entries<any>(doc.components.schemas).filter(([n]) => /Notification|Inbox|Device|Provider|Template|Preference/.test(n))));
    expect(text).not.toMatch(/"(password|secret|credential|apiKey|accessToken|refreshToken|tokenHash|token_encrypted|recipient|toAddress|email)":/i);
  });

  it('never accepts a recipient or owner from a client and offers no broadcast, campaign or free-form send', () => {
    const body = (n: string) => Object.keys(doc.components.schemas[n]?.properties ?? {});
    for (const n of ['RegisterDeviceDto', 'ReplaceTokenDto', 'UpdateNotificationPreferencesDto', 'MarkAllReadDto', 'RetryDto']) {
      expect(body(n).filter((k) => /^(user|account|recipient|owner)|^(to|email|phone)$/i.test(k))).toEqual([]);
    }
    expect(all().filter((k) => /\/notifications/.test(k)).filter((k) => /broadcast|campaign|send|segment/i.test(k))).toEqual([]);
  });
});
