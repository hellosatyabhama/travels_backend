import { Test } from '@nestjs/testing';
import { Injectable, Module } from '@nestjs/common';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import { createHash } from 'node:crypto';
import { Repository } from 'typeorm';
import { buildOptions } from './support/test-db';
import { IdempotencyModule } from '../../src/infrastructure/idempotency/idempotency.module';
import { IdempotencyRecord } from '../../src/infrastructure/idempotency/entities';
import { DbFactory } from '../../src/database/factories/db-factory';

@Injectable()
class Consumer {
  constructor(@InjectRepository(IdempotencyRecord) readonly repo: Repository<IdempotencyRecord>) {}
}

@Module({ imports: [IdempotencyModule], providers: [Consumer] })
class ConsumerModule {}

describe('idempotency persistence registration', () => {
  let consumer: Consumer;
  let close: () => Promise<void>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [TypeOrmModule.forRoot({ ...buildOptions(), autoLoadEntities: false }), ConsumerModule],
    }).compile();
    consumer = moduleRef.get(Consumer);
    close = () => moduleRef.close();
  });
  afterAll(async () => { await close(); });

  const fingerprint = (s: string) => createHash('sha256').update(s).digest('hex');
  const record = (key: string, over: Partial<IdempotencyRecord> = {}) =>
    consumer.repo.insert({
      scope: 'payments.create_order', idempotencyKey: key, requestFingerprint: fingerprint('a'),
      status: 'in_progress', expiresAt: new Date(Date.now() + 86_400_000), ...over,
    } as any);

  it('injects the IdempotencyRecord repository through the exported module', () => {
    expect(consumer.repo).toBeDefined();
    expect(consumer.repo.metadata.tableName).toBe('idempotency_records');
  });

  it('shares one entity definition with the data source (no duplicate metadata)', () => {
    const matches = consumer.repo.manager.connection.entityMetadatas.filter((m) => m.tableName === 'idempotency_records');
    expect(matches).toHaveLength(1);
  });

  it('persists and reads back a record', async () => {
    const key = `k-${Date.now()}-1`;
    await record(key);
    const found = await consumer.repo.findOneByOrFail({ idempotencyKey: key, scope: 'payments.create_order' });
    expect(found.status).toBe('in_progress');
    expect(found.requestFingerprint).toBe(fingerprint('a'));
  });

  it('rejects a duplicate key within the same scope and actor, including anonymous actors', async () => {
    const key = `k-${Date.now()}-2`;
    await record(key);
    await expect(record(key, { requestFingerprint: fingerprint('b') })).rejects.toThrow(/uq_idempotency_records_scope_actor_key/);
    await expect(record(key, { scope: 'bookings.create' })).resolves.toBeDefined();
  });

  it('scopes keys per actor', async () => {
    const ds = consumer.repo.manager.connection;
    const [u1, u2] = await ds.transaction(async (m) => { const f = new DbFactory(m); return [await f.user(), await f.user()]; });
    const key = `k-${Date.now()}-3`;
    await record(key, { actorId: u1 });
    await expect(record(key, { actorId: u2 })).resolves.toBeDefined();
    await expect(record(key, { actorId: u1 })).rejects.toThrow(/uq_idempotency_records_scope_actor_key/);
  });
});
