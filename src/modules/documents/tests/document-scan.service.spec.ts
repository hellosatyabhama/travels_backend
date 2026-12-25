import { DocumentScanService } from '../scanning/document-scan.service';

type Call = { sql: string; params?: unknown[] };

/** Unit-level regression tests with a recording DataSource. DB-backed behaviour is covered by the Wave 3 integration suite. */
function build(overrides: { dueRows?: { id: string }[]; claimRows?: unknown[] } = {}) {
  const calls: Call[] = [];
  const query = jest.fn(async (sql: string, params?: unknown[]) => {
    calls.push({ sql, params });
    if (/pg_try_advisory_lock/.test(sql)) return [{ ok: true }];
    if (/SELECT id FROM stored_files/.test(sql)) return overrides.dueRows ?? [];
    if (/SET scan_attempts = scan_attempts \+ 1/.test(sql)) return overrides.claimRows ?? [];
    return [];
  });
  const manager = { query };
  const ds: any = {
    query,
    createQueryRunner: () => ({ connect: async () => undefined, query, release: async () => undefined }),
    transaction: async (fn: (m: unknown) => Promise<unknown>) => fn(manager),
  };
  const published: unknown[][] = [];
  const audit: any = { publish: jest.fn(async (...a: unknown[]) => { published.push(a); }), record: jest.fn() };
  const registered: any[] = [];
  const registry: any = { register: (c: unknown) => registered.push(c) };
  const cfg: any = { scan: { timeoutMs: 1000, leaseSeconds: 300, maxAttempts: 5, concurrency: 2, workerEnabled: true, sweepEnabled: true, sweepSeconds: 60, sweepBatch: 50 } };
  const scanner: any = { name: 'clamav', isAvailable: async () => ({ available: true, version: 'x' }), scan: jest.fn() };
  const storage: any = { read: jest.fn() };
  const svc = new DocumentScanService(ds, cfg, audit, registry, scanner, storage);
  return { svc, calls, published, registered, audit };
}
const ID = '11111111-1111-4111-8111-111111111111';

describe('DocumentScanService scheduling (P0 hotfix regression)', () => {
  it('registers the outbox consumer in onModuleInit, before application bootstrap', () => {
    const { svc, registered } = build();
    (svc as any).onModuleInit();
    expect(registered.map((c) => c.name)).toEqual(['document-scan']);
  });

  it('claim: a pending file is claimable regardless of a future scan_next_attempt_at; backoff only applies to failed rows', async () => {
    const { svc, calls } = build();
    await svc.scanFile(ID);
    const claim = calls.find((c) => /scan_attempts = scan_attempts \+ 1/.test(c.sql))!.sql.replace(/\s+/g, ' ');
    // The old unconditional "(scan_next_attempt_at IS NULL OR scan_next_attempt_at <= now())" gate must be gone for pending rows.
    expect(claim).not.toMatch(/AND \(scan_next_attempt_at IS NULL OR scan_next_attempt_at <= now\(\)\)/);
    expect(claim).toMatch(/scan_status = 'pending' OR \(scan_status = 'failed' AND scan_next_attempt_at IS NOT NULL AND scan_next_attempt_at <= now\(\)\)/);
    expect(claim).toMatch(/scan_lease_until IS NULL OR scan_lease_until < now\(\)/);
  });

  it('sweep: requesting a scan never writes scan_next_attempt_at (that column is retry backoff only)', async () => {
    const { svc, calls, published } = build({ dueRows: [{ id: ID }] });
    expect(await svc.sweep()).toBe(1);
    expect(published).toHaveLength(1);
    expect(calls.filter((c) => /UPDATE stored_files SET scan_next_attempt_at/.test(c.sql))).toHaveLength(0);
  });

  it('sweep: selects pending files without a next-attempt gate and skips files with an in-flight/recent scan request', async () => {
    const { svc, calls } = build();
    await svc.sweep();
    const sel = calls.find((c) => /SELECT id FROM stored_files/.test(c.sql))!.sql.replace(/\s+/g, ' ');
    expect(sel).not.toMatch(/scan_status = 'pending' AND \(scan_next_attempt_at/);
    expect(sel).toMatch(/NOT EXISTS \(SELECT 1 FROM outbox_events/);
    expect(sel).toMatch(/event_type = \$3/);
    expect(sel).toMatch(/status = 'pending'/);
    expect(sel).toMatch(/created_at > now\(\) - make_interval/);
  });

  it('claim returning no row (verdict reached / leased elsewhere) is skipped without side effects', async () => {
    const { svc, audit } = build({ claimRows: [] });
    expect(await svc.scanFile(ID)).toBe('skipped');
    expect(audit.publish).not.toHaveBeenCalled();
  });
});
