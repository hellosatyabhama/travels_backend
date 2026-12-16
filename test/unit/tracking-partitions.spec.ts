import { PartitionMaintenanceService } from '../../src/modules/tracking/partition-maintenance.service';

const cfg = (o: Record<string, unknown> = {}) => ({ enabled: true, partitionMinAheadMonths: 1, partitionMonthsAhead: 3, partitionWorkerEnabled: false, partitionCheckIntervalMinutes: 1440, ...o }) as never;
const ym = (d: Date) => `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
const month = (k: number) => ym(new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + k, 1)));
/** A stand-in for the data source that answers only the two reads and the one function the service issues. */
const ds = (have: string[], defaultRows = 0, ensure?: () => unknown) => ({
  query: jest.fn(async (sql: string) => {
    if (/pg_inherits/.test(sql)) return have.map((m) => ({ relname: `driver_locations_${m}` }));
    if (/fn_driver_location_default_rows/.test(sql)) return [{ n: defaultRows }];
    if (/fn_ensure_driver_location_partitions/.test(sql)) { const r = ensure?.(); return [{ n: r ?? 0 }]; }
    throw new Error(`unexpected ${sql}`);
  }),
  transaction: jest.fn(),
}) as never;
const audit = { record: jest.fn() } as never;

describe('PartitionMaintenanceService (non-destructive, Phase 16.10)', () => {
  it('reports coverage from the existing month partitions without any destructive statement', async () => {
    const d = ds([month(0), month(1), month(2)], 0);
    const s = await new PartitionMaintenanceService(d, cfg(), audit).status();
    expect(s).toMatchObject({ coverageOk: true, defaultPartitionRows: 0, monthsAheadRequired: 1, workerEnabled: false });
    expect(s.coveredUntil).toBe(new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 3, 1)).toISOString());
    for (const [sql] of (d as any).query.mock.calls) expect(sql).not.toMatch(/\b(DROP|DETACH|DELETE|TRUNCATE)\b/i);
  });

  it('refuses ingestion (503) when the current or the required next month has no partition, so no row can reach the default partition', async () => {
    for (const have of [[], [month(0)], [month(1)]]) {
      await expect(new PartitionMaintenanceService(ds(have), cfg(), audit).assertCoverage()).rejects.toMatchObject({ response: { code: 'TRACKING_PARTITION_COVERAGE_MISSING' } });
    }
    await expect(new PartitionMaintenanceService(ds([month(0), month(1)]), cfg(), audit).assertCoverage()).resolves.toBeUndefined();
    await expect(new PartitionMaintenanceService(ds([month(0)]), cfg({ partitionMinAheadMonths: 0 }), audit).assertCoverage()).resolves.toBeUndefined();
  });

  it('reports a blocker, and changes nothing, when the default partition holds rows for a month that must be created', async () => {
    const d = ds([month(0)], 3, () => { throw Object.assign(new Error('updated partition constraint for default partition "driver_locations_default" would be violated by some row'), { code: '23514' }); });
    await expect(new PartitionMaintenanceService(d, cfg(), audit).ensure(3, null)).rejects.toMatchObject({ response: { code: 'TRACKING_PARTITION_BLOCKED' }, status: 409 });
  });

  it('maps lock timeouts and other failures to sanitised 503s and never leaks the database message', async () => {
    const busy = ds([], 0, () => { throw new Error('canceling statement due to lock timeout'); });
    await expect(new PartitionMaintenanceService(busy, cfg(), audit).ensure(1, null)).rejects.toMatchObject({ response: { code: 'TRACKING_PARTITION_BUSY' } });
    const other = ds([], 0, () => { throw new Error('connection to server at 10.0.0.5 lost'); });
    const e = await new PartitionMaintenanceService(other, cfg(), audit).ensure(1, null).catch((x) => x);
    expect(e.response.code).toBe('TRACKING_PARTITION_FAILED'); expect(JSON.stringify(e.response)).not.toContain('10.0.0.5');
  });

  it('does not start the worker unless it is explicitly enabled', async () => {
    const svc = new PartitionMaintenanceService(ds([month(0), month(1)]), cfg({ enabled: false }), audit);
    await svc.onModuleInit(); expect((svc as any).timer).toBeNull();
    const on = new PartitionMaintenanceService(ds([month(0), month(1)], 0, () => 0), cfg({ partitionWorkerEnabled: true }), audit);
    await on.onModuleInit(); expect((on as any).timer).not.toBeNull(); on.onModuleDestroy();
  });
});
