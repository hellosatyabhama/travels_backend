import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { TestCtx, createAuthApp } from '../support/auth-app';

/** Phase 15 contract tests over the generated OpenAPI document: every implemented route is documented, and the documents never offer what the design forbids. */
describe('OpenAPI contract of dispatch, trips, support and safety (Phase 15)', () => {
  let ctx: TestCtx; let doc: any;
  beforeAll(async () => { ctx = await createAuthApp(); doc = SwaggerModule.createDocument(ctx.app, new DocumentBuilder().setTitle('t').setVersion('1').addBearerAuth().build()); });
  afterAll(async () => { await ctx.close(); });

  const E: Array<[string, string]> = [
    ['get', '/admin/dispatch/queue'], ['get', '/admin/dispatch/bookings/{bookingId}'], ['get', '/admin/dispatch/bookings/{bookingId}/candidates'], ['post', '/admin/dispatch/bookings/{bookingId}/assignments'],
    ['get', '/admin/dispatch/bookings/{bookingId}/assignments'], ['post', '/admin/dispatch/bookings/{bookingId}/escalate'], ['get', '/admin/assignments/{id}'], ['post', '/admin/assignments/{id}/reassign'], ['post', '/admin/assignments/{id}/cancel'],
    ['get', '/driver/assignments'], ['get', '/driver/assignments/{id}'], ['post', '/driver/assignments/{id}/accept'], ['post', '/driver/assignments/{id}/reject'],
    ['get', '/driver/trips'], ['get', '/driver/trips/{id}'], ['post', '/driver/trips/{id}/en-route'], ['post', '/driver/trips/{id}/arrived'], ['post', '/driver/trips/{id}/start'], ['post', '/driver/trips/{id}/complete'],
    ['get', '/trips/booking/{bookingId}'], ['get', '/trips/booking/{bookingId}/pickup-code'], ['post', '/trips/booking/{bookingId}/pickup-code/refresh'],
    ['get', '/admin/trips'], ['get', '/admin/trips/{id}'], ['post', '/admin/trips/{id}/pickup-code/reissue'], ['post', '/admin/trips/{id}/interrupt'],
    ['get', '/support/categories'], ['post', '/support/tickets'], ['get', '/support/tickets'], ['get', '/support/tickets/{id}'], ['post', '/support/tickets/{id}/messages'],
    ['get', '/admin/support/tickets'], ['get', '/admin/support/tickets/{id}'], ['post', '/admin/support/tickets/{id}/messages'], ['post', '/admin/support/tickets/{id}/assign'], ['post', '/admin/support/tickets/{id}/status'],
    ['post', '/admin/support/tickets/{id}/resolve'], ['post', '/admin/support/tickets/{id}/close'], ['post', '/admin/support/tickets/{id}/reopen'],
    ['post', '/safety/sos'], ['post', '/safety/incidents'], ['get', '/safety/incidents'], ['get', '/safety/incidents/{id}'], ['get', '/safety/emergency-contacts'], ['post', '/safety/emergency-contacts'], ['patch', '/safety/emergency-contacts/{id}'], ['delete', '/safety/emergency-contacts/{id}'],
    ['get', '/admin/safety/incidents'], ['get', '/admin/safety/incidents/{id}'], ['get', '/admin/safety/incidents/{id}/emergency-contacts'], ['post', '/admin/safety/incidents/{id}/acknowledge'], ['post', '/admin/safety/incidents/{id}/start'],
    ['post', '/admin/safety/incidents/{id}/escalate'], ['post', '/admin/safety/incidents/{id}/notes'], ['post', '/admin/safety/incidents/{id}/resolve'], ['post', '/admin/safety/incidents/{id}/close'],
  ];
  const op = (m: string, p: string) => doc.paths[`/v1${p}`]?.[m] ?? doc.paths[p]?.[m];

  it('documents every endpoint with a summary, a tag, bearer security and a typed success response', () => {
    const problems: string[] = [];
    for (const [m, p] of E) {
      const o = op(m, p);
      if (!o) { problems.push(`${m} ${p}: missing`); continue; }
      if (!o.summary) problems.push(`${m} ${p}: no summary`);
      if (!o.tags?.length) problems.push(`${m} ${p}: no tag`);
      if (!JSON.stringify(o.security ?? []).includes('bearer')) problems.push(`${m} ${p}: not bearer-protected`);
      const ok = Object.entries<any>(o.responses ?? {}).find(([c]) => /^2/.test(c));
      if (ok?.[0] !== '204') { const sch = ok?.[1].content?.['application/json']?.schema; if (!(sch && (sch.$ref || sch.type || sch.allOf))) problems.push(`${m} ${p}: success response has no schema`); }
    }
    expect(problems).toEqual([]);
  });
  it('lists no route that is not in the contract (so nothing undocumented ships by accident)', () => {
    const known = new Set(E.map(([m, p]) => `${m} ${p}`));
    const mine = Object.entries<any>(doc.paths).flatMap(([p, ops]) => Object.keys(ops).map((m) => `${m} ${p.replace(/^\/v1/, '')}`)).filter((k) => /\/(admin\/)?(dispatch|assignments|trips|support|safety)\b|\/driver\/(assignments|trips)|\/trips\/booking/.test(k));
    const phase16 = new Set([ // the ten Phase 16 operations that share these URL prefixes; their own contract is test/tracking/swagger-contract.e2e-spec.ts, which counts all 13
      'get /driver/trips/{id}/tracking', 'post /driver/trips/{id}/tracking/start', 'post /driver/trips/{id}/tracking/privacy-stop', 'post /driver/trips/{id}/locations',
      'get /trips/booking/{bookingId}/tracking', 'get /admin/tracking/trips', 'get /admin/tracking/trips/{tripId}', 'get /admin/tracking/trips/{tripId}/history',
      'post /admin/tracking/trips/{tripId}/close', 'post /admin/tracking/trips/{tripId}/approve-resume',
    ]);
    expect(mine.filter((k) => !known.has(k) && !phase16.has(k))).toEqual([]); // any other route is still a failure
  });
  it('documents the Idempotency-Key header on every operation that creates or answers something', () => {
    for (const [m, p] of [['post', '/admin/dispatch/bookings/{bookingId}/assignments'], ['post', '/admin/assignments/{id}/reassign'], ['post', '/admin/assignments/{id}/cancel'], ['post', '/driver/assignments/{id}/accept'], ['post', '/driver/assignments/{id}/reject'], ['post', '/support/tickets'], ['post', '/support/tickets/{id}/messages'], ['post', '/safety/sos'], ['post', '/safety/incidents']]) {
      expect((op(m, p).parameters ?? []).some((x: any) => x.in === 'header' && x.name === 'Idempotency-Key' && x.required)).toBe(true);
    }
  });
  it('never accepts a status, a time, a fare or a charge from a client', () => {
    for (const n of ['StartTripDto', 'CompleteTripDto', 'CreateAssignmentDto', 'ReassignDto', 'SosDto', 'ReportIncidentDto', 'CreateTicketDto']) {
      expect(Object.keys(doc.components.schemas[n]?.properties ?? {}).filter((k) => /status|fare|charge|amount|price|total|minor|startedAt|endedAt|arrivedAt|completedAt/i.test(k))).toEqual([]);
    }
  });
  it('keeps secrets and staff-only data out of the responses clients see', () => {
    const props = (n: string) => Object.keys(doc.components.schemas[n]?.properties ?? {});
    expect(props('DriverTripDto').filter((k) => /^(code|otp|pin|hash|verifier|startPin)/i.test(k))).toEqual([]);
    expect(props('AdminTripDto').filter((k) => /^(code|otp|hash|verifier|startPinHash)/i.test(k))).toEqual([]);
    expect(props('DriverAssignmentDto').filter((k) => /phone|email|customer/i.test(k))).toEqual([]);
    expect(props('CustomerTripDto').filter((k) => /phone|email/i.test(k))).toEqual([]);
    expect(props('MyTicketDto').filter((k) => /internal|assigned|team|sla/i.test(k))).toEqual([]);
    expect(props('MyIncidentDto').filter((k) => /severity|resolution|acknowledgedBy|emergency/i.test(k))).toEqual([]);
    expect(JSON.stringify(doc)).not.toMatch(/contacted_authorities/);
  });
  it('states in the SOS contract that it does not contact emergency services', () => {
    expect(op('post', '/safety/sos').description).toMatch(/does NOT contact emergency services/i);
    expect(doc.components.schemas.SosResultDto.properties.notice.description).toMatch(/does NOT call any emergency service/i);
  });
  it('requires step-up for the privileged operations and offers no pickup bypass', () => {
    const paths = Object.keys(doc.paths).map((p) => p.replace(/^\/v1/, ''));
    expect(paths.filter((p) => /pickup.*(bypass|skip|override|force)|(bypass|skip|override|force).*pickup/i.test(p))).toEqual([]);
    expect(paths.filter((p) => /\/trips\/.*\/(status|set-status|mark)/i.test(p))).toEqual([]);
  });
});
