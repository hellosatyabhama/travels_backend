import { existsSync } from 'node:fs';
import Redis from 'ioredis';
import Joi from 'joi';
import { envValidationSchema } from '../../src/config/env.validation';
import { scrubForLog, scrubText } from '../../src/infrastructure/logger/app-logger.service';
import { LatestLocationCache, CachedPosition } from '../../src/modules/tracking/latest-location.cache';
import { prepareEvent } from '../../src/modules/tracking/location-ingest.service';
import { EventKey, compareKeys, hex32, microsToIso, parseInstant, reasonProblem } from '../../src/modules/tracking/tracking-support';

if (existsSync('.env') && !process.env.REDIS_HOST) process.loadEnvFile('.env');

const CFG = { maxAgeS: 21600, futureS: 30 };
const NOW = 1_800_000_000_000_000n; // microseconds
const START = NOW - 60_000_000n;
const base = (o: Record<string, unknown> = {}) => ({ clientEventId: 'evt-00000001', clientSequence: 1, recordedAt: microsToIso(NOW - 1_000_000n), latitude: 12.9, longitude: 77.5, ...o });
const bad = (o: Record<string, unknown>) => { const r = prepareEvent(base(o), 0, CFG, NOW, START); return 'code' in r ? r.code : 'ok'; };

describe('tracking: time and ordering primitives', () => {
  it('parses strict ISO instants to exact microseconds and round-trips them', () => {
    expect(parseInstant('2026-12-15T10:00:00.123456Z')).toBe(BigInt(Date.UTC(2026, 11, 15, 10, 0, 0)) * 1000n + 123456n);
    expect(parseInstant('2026-12-15T15:30:00+05:30')).toBe(parseInstant('2026-12-15T10:00:00Z'));
    expect(microsToIso(parseInstant('2026-12-15T10:00:00.123456Z')!)).toBe('2026-12-15T10:00:00.123456Z');
    for (const v of ['2026-12-15', '2026-12-15T10:00:00', 'yesterday', '2026-02-31T10:00:00Z', '2026-13-01T10:00:00Z', '', 5, null, undefined, '2026-12-15T10:00:00.1234567Z']) expect(parseInstant(v)).toBeNull();
  });

  it('orders by time, then sequence, then event id, and is a total order', () => {
    const k = (micros: number, seq: number, eid: string): EventKey => ({ micros: BigInt(micros), seq: BigInt(seq), eid });
    expect(compareKeys(k(1, 9, 'b'), k(2, 0, 'a'))).toBe(-1);
    expect(compareKeys(k(2, 1, 'b'), k(2, 2, 'a'))).toBe(-1);
    expect(compareKeys(k(2, 2, 'a'), k(2, 2, 'b'))).toBe(-1);
    expect(compareKeys(k(2, 2, 'b'), k(2, 2, 'b'))).toBe(0);
    expect(compareKeys(k(2, 2, 'b'), k(2, 2, 'a'))).toBe(1);
    expect(hex32('ABCDEF01-2345-4678-89AB-CDEF01234567')).toBe('abcdef012345467889abcdef01234567');
  });
});

describe('tracking: event validation (hard errors)', () => {
  it('accepts a well-formed event and normalises it', () => {
    const r = prepareEvent(base({ accuracyM: 8.456, speedMps: 11.2, headingDeg: 359.999, altitudeM: 920.5, source: 'fused' }), 3, CFG, NOW, START);
    expect('code' in r).toBe(false);
    if (!('code' in r)) { expect(r).toMatchObject({ index: 3, id: 'evt-00000001', lat: 12.9, lng: 77.5, acc: 8.46, hdg: 0, alt: 920.5, source: 'fused' }); }
  });
  it('rejects bad coordinates, types and ranges with a stable code', () => {
    expect(bad({ latitude: 90.0001 })).toBe('INVALID_COORDINATES'); expect(bad({ latitude: -90.1 })).toBe('INVALID_COORDINATES');
    expect(bad({ longitude: 180.01 })).toBe('INVALID_COORDINATES'); expect(bad({ longitude: Number.NaN })).toBe('INVALID_COORDINATES');
    expect(bad({ latitude: Number.POSITIVE_INFINITY })).toBe('INVALID_COORDINATES'); expect(bad({ latitude: '12.9' })).toBe('INVALID_COORDINATES'); expect(bad({ longitude: null })).toBe('INVALID_COORDINATES');
    expect(bad({ accuracyM: -0.01 })).toBe('INVALID_FIELD'); expect(bad({ speedMps: -1 })).toBe('INVALID_FIELD'); expect(bad({ headingDeg: 360 })).toBe('INVALID_FIELD'); expect(bad({ headingDeg: -1 })).toBe('INVALID_FIELD');
    expect(bad({ altitudeM: 30000 })).toBe('INVALID_FIELD'); expect(bad({ clientSequence: -1 })).toBe('INVALID_FIELD'); expect(bad({ clientSequence: 1.5 })).toBe('INVALID_FIELD');
    expect(bad({ clientSequence: Number.MAX_SAFE_INTEGER + 10 })).toBe('INVALID_FIELD'); expect(bad({ clientEventId: 'short' })).toBe('INVALID_FIELD'); expect(bad({ clientEventId: 'has space in it' })).toBe('INVALID_FIELD');
    expect(bad({ source: 'x' })).toBe('INVALID_FIELD'); expect(bad({ recordedAt: '2026-12-15' })).toBe('INVALID_FIELD');
  });
  it('refuses ownership fields and non-objects: the server alone decides driver, vehicle, assignment and trip', () => {
    for (const k of ['driverId', 'vehicleId', 'assignmentId', 'tripId', 'trackingSessionId', 'userId', 'extra']) expect(bad({ [k]: 'x' })).toBe('INVALID_FIELD');
    for (const v of [null, 5, 'x', [], undefined]) { const r = prepareEvent(v, 0, CFG, NOW, START); expect('code' in r && r.code).toBe('INVALID_EVENT'); }
  });
  it('applies the age, future-tolerance and session-start rules exactly at their edges', () => {
    expect(bad({ recordedAt: microsToIso(NOW - 21600n * 1_000_000n) })).toBe('EVENT_BEFORE_SESSION'); // old enough to be allowed by age, but it predates the session
    const early = prepareEvent(base({ recordedAt: microsToIso(NOW - 21600n * 1_000_000n - 1n) }), 0, CFG, NOW, NOW - 30_000_000_000n);
    expect('code' in early && early.code).toBe('EVENT_TOO_OLD');
    const edge = prepareEvent(base({ recordedAt: microsToIso(NOW - 21600n * 1_000_000n) }), 0, CFG, NOW, NOW - 30_000_000_000n);
    expect('code' in edge).toBe(false);
    expect(bad({ recordedAt: microsToIso(NOW + 30_000_000n) })).toBe('ok'); expect(bad({ recordedAt: microsToIso(NOW + 30_000_001n) })).toBe('EVENT_IN_FUTURE');
    expect(bad({ recordedAt: microsToIso(START) })).toBe('ok'); expect(bad({ recordedAt: microsToIso(START - 1n) })).toBe('EVENT_BEFORE_SESSION'); // an event may not predate its session
    expect(bad({ recordedAt: microsToIso(START - 5_000_000n) })).toBe('EVENT_BEFORE_SESSION'); // device clock running slow is rejected, not silently accepted
  });
  it('gives identical fingerprints to identical events and different ones to any changed field', () => {
    const f = (o: Record<string, unknown> = {}) => { const r = prepareEvent(base(o), 0, CFG, NOW, START); return 'code' in r ? r.code : r.print; };
    expect(f()).toBe(f());
    for (const o of [{ latitude: 12.9001 }, { longitude: 77.5001 }, { clientSequence: 2 }, { recordedAt: microsToIso(NOW - 999_999n) }, { accuracyM: 1 }, { speedMps: 1 }, { headingDeg: 1 }, { altitudeM: 1 }, { source: 'gps' }]) expect(f(o)).not.toBe(f());
  });
});

describe('tracking: reasons are free of personal data', () => {
  it('accepts a plain reason and refuses coordinates, e-mail, long numbers, control characters and bad lengths', () => {
    expect(reasonProblem('Personal emergency, stopping now')).toBeNull();
    expect(reasonProblem('ab')).not.toBeNull(); expect(reasonProblem('x'.repeat(501))).not.toBeNull(); expect(reasonProblem(5)).not.toBeNull();
    expect(reasonProblem('at 12.934567, 77.612345')).toMatch(/coordinates/); expect(reasonProblem('mail me a@b.example')).toMatch(/e-mail/);
    expect(reasonProblem('call 9876543210 now')).toMatch(/numbers/); expect(reasonProblem('bad\u0000char')).toMatch(/control/);
  });
});

describe('tracking: nothing precise reaches a log', () => {
  it('scrubs coordinates by key, by structure and by pattern', () => {
    const out = JSON.stringify(scrubForLog({ a: 1, latitude: 12.987654, nested: { lng: 77.1, ok: 'fine', deep: { coordinates: [77.1, 12.9] } }, events: [{ latitude: 1 }], body: { events: [] }, msg: 'at 12.987654, 77.123456 now', wkt: 'POINT(77.123456 12.987654)', geo: { type: 'Point', coordinates: [77, 12] }, authorization: 'Bearer x', token: 'abc' }));
    expect(out).not.toMatch(/12\.987654|77\.123456|77\.1\b|Bearer x|"abc"/); expect(out).toContain('"ok":"fine"');
    expect(scrubText('geometry 0101000020E6100000AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA end')).toContain('[POSITION]');
    expect(scrubText('jwt eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4eHh4eHh4eCJ9.c2lnbmF0dXJlc2lnbg done')).toContain('[TOKEN]');
    expect(scrubText('route /v1/driver/trips/abc/locations took 5ms')).toBe('route /v1/driver/trips/abc/locations took 5ms'); // ordinary text is untouched
  });
});

describe('tracking: environment validation', () => {
  const one = (k: string, v?: unknown) => envValidationSchema.extract(k).validate(v);
  const partitions = (o: Record<string, unknown>) => Joi.object({ TRACKING_PARTITION_MIN_AHEAD_MONTHS: envValidationSchema.extract('TRACKING_PARTITION_MIN_AHEAD_MONTHS'), TRACKING_PARTITION_MONTHS_AHEAD: envValidationSchema.extract('TRACKING_PARTITION_MONTHS_AHEAD') }).validate(o);
  it('is off by default, with the approved technical defaults and no retention setting', () => {
    const defaults: Record<string, unknown> = { TRACKING_ENABLED: false, TRACKING_MAX_BATCH: 50, TRACKING_MAX_EVENT_AGE_SECONDS: 21600, TRACKING_FUTURE_TOLERANCE_SECONDS: 30, TRACKING_STALE_AFTER_SECONDS: 60, TRACKING_CACHE_TTL_SECONDS: 300, TRACKING_PARTITION_WORKER_ENABLED: false };
    for (const [k, v] of Object.entries(defaults)) expect([k, one(k).value]).toEqual([k, v]);
    expect(Object.keys(envValidationSchema.describe().keys).filter((k) => /RETENTION|PURGE|DELETE/i.test(k) && k.startsWith('TRACKING'))).toEqual([]);
  });
  it('rejects values outside their bounds and an inconsistent partition setting', () => {
    for (const [k, v] of [['TRACKING_MAX_BATCH', 0], ['TRACKING_MAX_BATCH', 201], ['TRACKING_FUTURE_TOLERANCE_SECONDS', 301], ['TRACKING_STALE_AFTER_SECONDS', 1], ['TRACKING_CACHE_TTL_SECONDS', 5], ['TRACKING_SOCKET_REVALIDATE_SECONDS', 1], ['TRACKING_HISTORY_MAX_POINTS', 0], ['TRACKING_ENABLED', 'maybe']] as const)
      expect([k, one(k, v).error !== undefined]).toEqual([k, true]);
    expect(partitions({ TRACKING_PARTITION_MIN_AHEAD_MONTHS: 3, TRACKING_PARTITION_MONTHS_AHEAD: 1 }).error).toBeDefined();
    expect(partitions({ TRACKING_PARTITION_MIN_AHEAD_MONTHS: 1, TRACKING_PARTITION_MONTHS_AHEAD: 3 }).error).toBeUndefined();
  });
});

describe('tracking: Redis compare-and-set mirrors the database ordering', () => {
  let redis: Redis; let cache: LatestLocationCache;
  beforeAll(() => {
    redis = new Redis({ host: process.env.REDIS_HOST ?? '127.0.0.1', port: Number(process.env.REDIS_PORT ?? 6380), lazyConnect: false });
    cache = new LatestLocationCache({ getClient: () => redis } as never, { cacheTtlSeconds: 60 } as never);
  });
  afterAll(async () => { await redis.quit(); });
  const pos = (k: EventKey): CachedPosition => ({ micros: k.micros.toString(), seq: k.seq.toString(), eid: k.eid, lat: 1, lng: 2, acc: null, hdg: null, spd: null, rec: microsToIso(k.micros) });
  const rnd = (n: number) => Math.floor(Math.random() * n);
  const eid = () => Array.from({ length: 32 }, () => '0123456789abcdef'[rnd(16)]).join('');

  it('ends on the greatest key whatever the arrival order (property check against compareKeys)', async () => {
    for (let round = 0; round < 25; round++) {
      const sid = `unit-${Date.now()}-${round}-${rnd(1e9)}`;
      const keys: EventKey[] = Array.from({ length: 12 }, () => ({ micros: 1_800_000_000_000_000n + BigInt(rnd(4)), seq: BigInt(rnd(3)), eid: eid() }));
      let best: EventKey | null = null; const accepted: boolean[] = []; const expected: boolean[] = [];
      for (const k of keys) { expected.push(!best || compareKeys(k, best) > 0); if (!best || compareKeys(k, best) > 0) best = k; accepted.push(await cache.put(sid, pos(k))); }
      expect(accepted).toEqual(expected);
      const got = await cache.get(sid); expect({ m: got?.micros, s: got?.seq, e: got?.eid }).toEqual({ m: best!.micros.toString(), s: best!.seq.toString(), e: best!.eid });
      await redis.del(`sb-travels:trk:v1:latest:${sid}`);
    }
  });
  it('is exact at microsecond precision and for sequences near 2^53', async () => {
    const sid = `unit-prec-${Date.now()}`;
    const t = 1_800_000_000_123_456n;
    expect(await cache.put(sid, pos({ micros: t, seq: 9007199254740990n, eid: 'a'.repeat(32) }))).toBe(true);
    expect(await cache.put(sid, pos({ micros: t, seq: 9007199254740990n, eid: 'a'.repeat(32) }))).toBe(false); // identical key: no change
    expect(await cache.put(sid, pos({ micros: t - 1n, seq: 9007199254740991n, eid: 'f'.repeat(32) }))).toBe(false); // one microsecond older loses whatever its sequence
    expect(await cache.put(sid, pos({ micros: t, seq: 9007199254740991n, eid: '0'.repeat(32) }))).toBe(true);
    expect(await cache.put(sid, pos({ micros: t + 1n, seq: 0n, eid: '0'.repeat(32) }))).toBe(true);
    await redis.del(`sb-travels:trk:v1:latest:${sid}`);
  });
  it('fences a session: invalidate removes the value and refuses any later write', async () => {
    const sid = `unit-fence-${Date.now()}`;
    expect(await cache.put(sid, pos({ micros: 5n, seq: 1n, eid: 'b'.repeat(32) }))).toBe(true);
    await cache.invalidate(sid);
    expect(await cache.get(sid)).toBeNull();
    expect(await cache.put(sid, pos({ micros: 99n, seq: 9n, eid: 'c'.repeat(32) }))).toBe(false);
    await redis.del(`sb-travels:trk:v1:fence:${sid}`);
  });
  it('treats every Redis failure as a miss, never as an error', async () => {
    const broken = new LatestLocationCache({ getClient: () => ({ eval: () => Promise.reject(new Error('down')), hget: () => Promise.reject(new Error('down')), multi: () => { throw new Error('down'); } }) } as never, { cacheTtlSeconds: 60 } as never);
    expect(await broken.put('s', pos({ micros: 1n, seq: 1n, eid: 'a'.repeat(32) }))).toBe(false);
    expect(await broken.get('s')).toBeNull();
    await expect(broken.invalidate('s')).resolves.toBeUndefined();
  });
});
