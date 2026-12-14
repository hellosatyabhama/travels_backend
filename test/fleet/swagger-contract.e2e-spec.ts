import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { TestCtx, createAuthApp } from '../support/auth-app';

/**
 * Phase 11.25 contract tests over the generated OpenAPI document: every fleet route is documented with a typed success response, requires a
 * bearer token, is labelled with a tag, and the schemas never expose storage, hash or ciphertext properties. Partner self-service routes do
 * not exist (D-01).
 */
describe('OpenAPI contract of the fleet, driver and document APIs (Phase 11.25)', () => {
  let ctx: TestCtx;
  let doc: any;
  beforeAll(async () => {
    ctx = await createAuthApp();
    doc = SwaggerModule.createDocument(ctx.app, new DocumentBuilder().setTitle('t').setVersion('1').addBearerAuth().build());
  });
  afterAll(async () => { await ctx.close(); });

  const EXPECTED: Array<[string, string]> = [
    // driver app
    ['get', '/driver/me'], ['patch', '/driver/me'], ['put', '/driver/licence'], ['get', '/driver/document-requirements'], ['get', '/driver/documents'], ['post', '/driver/documents'],
    ['get', '/driver/documents/{documentId}'], ['get', '/driver/onboarding'], ['post', '/driver/onboarding/submit'], ['get', '/driver/vehicle'], ['get', '/driver/availability'], ['put', '/driver/availability'],
    // driver administration
    ['get', '/admin/drivers'], ['post', '/admin/drivers/lookup'], ['get', '/admin/drivers/{id}'], ['patch', '/admin/drivers/{id}'], ['post', '/admin/drivers/{id}/approve'],
    ['post', '/admin/drivers/{id}/request-changes'], ['post', '/admin/drivers/{id}/reject'], ['post', '/admin/drivers/{id}/suspend'], ['post', '/admin/drivers/{id}/reinstate'],
    ['get', '/admin/drivers/{driverId}/vehicle-assignments'], ['post', '/admin/drivers/{driverId}/vehicle-assignments'], ['delete', '/admin/drivers/{driverId}/vehicle-assignments/{assignmentId}'],
    ['get', '/admin/licence-class-rules'], ['post', '/admin/licence-class-rules'], ['post', '/admin/licence-class-rules/{id}/activate'], ['post', '/admin/licence-class-rules/{id}/retire'],
    // documents
    ['get', '/admin/documents'],
    // availability and maintenance
    ['post', '/admin/availability-blocks'], ['delete', '/admin/availability-blocks/{id}'], ['get', '/admin/vehicles/{vehicleId}/calendar'], ['get', '/admin/drivers/{driverId}/calendar'],
    ['get', '/admin/vehicles/{vehicleId}/maintenance'], ['post', '/admin/vehicles/{vehicleId}/maintenance'], ['patch', '/admin/maintenance/{id}'],
    ['post', '/admin/maintenance/{id}/start'], ['post', '/admin/maintenance/{id}/complete'], ['post', '/admin/maintenance/{id}/cancel'],
    // earlier batches (regression of the inventory)
    ['get', '/admin/partners'], ['get', '/admin/vehicles'], ['get', '/admin/vehicle-categories'],
  ];
  const ops = (): Array<{ method: string; path: string; op: any }> =>
    Object.entries<any>(doc.paths).flatMap(([path, item]) => Object.entries<any>(item).filter(([m]) => ['get', 'post', 'put', 'patch', 'delete'].includes(m)).map(([method, op]) => ({ method, path: path.replace(/^\/v\d+/, ''), op })));

  it('documents every Phase 11 endpoint', () => {
    const have = new Set(ops().map((o) => `${o.method} ${o.path}`));
    const missing = EXPECTED.filter(([m, p]) => !have.has(`${m} ${p}`)).map(([m, p]) => `${m} ${p}`);
    expect(missing).toEqual([]);
  });

  it('gives every fleet operation a summary, a tag, bearer security and a typed success response', () => {
    const fleet = ops().filter((o) => /^\/(admin\/(drivers|licence-class-rules|documents|availability-blocks|maintenance|vehicles|partners|vehicle-categories)|driver\b)/.test(o.path));
    expect(fleet.length).toBeGreaterThan(60);
    const problems: string[] = [];
    for (const { method, path, op } of fleet) {
      const id = `${method} ${path}`;
      if (!op.summary) problems.push(`${id}: no summary`);
      if (!op.tags?.length) problems.push(`${id}: no tag`);
      if (!JSON.stringify(op.security ?? []).includes('bearer')) problems.push(`${id}: no bearer security`);
      const ok = Object.entries<any>(op.responses ?? {}).filter(([c]) => /^2/.test(c));
      if (!ok.length) { problems.push(`${id}: no 2xx response`); continue; }
      const [status, r] = ok[0];
      const schema = r.content?.['application/json']?.schema;
      // 204 answers carry no body, and file downloads (`/file`) stream bytes with a documented content type (@ApiProduces)
      const noBody = status === '204' || (method === 'get' && /\/file$/.test(path));
      if (!noBody && !(schema && (schema.$ref || schema.type || schema.allOf || schema.oneOf))) problems.push(`${id}: success response has no schema`);
    }
    expect(problems).toEqual([]);
  });

  // Deliberate, reviewed exceptions: staff-only file INTEGRITY hashes (not secrets), public legal-document hashes and the one-time TOTP setup secret.
  const ALLOWED = new Set(['TotpSetupDto.secret', 'LegalDocumentSummaryDto.contentSha256', 'LegalDocumentDto.contentSha256', 'VehiclePhotoDto.sha256', 'DocumentFileInfoDto.sha256']);

  it('never exposes storage, ciphertext, blind-index or credential properties in any schema (reviewed exceptions only)', () => {
    const bad: string[] = [];
    for (const [name, s] of Object.entries<any>(doc.components?.schemas ?? {})) {
      for (const prop of Object.keys(s.properties ?? {})) {
        if (/encrypted|ciphertext|blindindex|sha256|storage(key|path)|passwordhash|secret|licencenumberhash/i.test(prop) && !ALLOWED.has(`${name}.${prop}`)) bad.push(`${name}.${prop}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('keeps scan internals, hashes and full licence numbers out of every driver-facing schema', () => {
    const driverFacing = ['DriverMeDto', 'DriverLicenceDto', 'DriverDocumentDto', 'DriverDocumentListDto', 'DriverDocumentRequirementDto', 'OnboardingProgressDto', 'DriverVehicleDto', 'DriverAvailabilityDto'];
    for (const n of driverFacing) {
      const props = Object.keys(doc.components.schemas[n]?.properties ?? {});
      expect(props.length).toBeGreaterThan(0);
      expect(props.filter((p) => /sha256|hash|scan|storage|encrypted|licenceNumber$|documentNumber/i.test(p))).toEqual([]);
    }
  });

  it('exposes no partner self-service route (D-01) and no unauthenticated fleet route', () => {
    expect(ops().filter((o) => /^\/partner\b/.test(o.path)).map((o) => o.path)).toEqual([]);
    const open = ops().filter((o) => /^\/(admin|driver)\b/.test(o.path) && !JSON.stringify(o.op.security ?? []).includes('bearer')).map((o) => `${o.method} ${o.path}`);
    expect(open).toEqual([]);
  });
});
