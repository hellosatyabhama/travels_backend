import { Test } from '@nestjs/testing';
import { INestApplicationContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { Queue, Worker } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { OutboxDispatcher } from '../src/infrastructure/outbox/outbox-dispatcher.service';
import { OutboxEvent } from '../src/infrastructure/outbox/entities/outbox-event.entity';

jest.setTimeout(30000);

describe('Outbox and background jobs (e2e)', () => {
  let app: INestApplicationContext;
  let dataSource: DataSource;
  let outbox: OutboxService;
  let dispatcher: OutboxDispatcher;
  let config: ConfigService;
  let queue: Queue;

  const createdIds: string[] = [];

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = module;
    await app.init();

    dataSource = app.get(DataSource);
    outbox = app.get(OutboxService);
    dispatcher = app.get(OutboxDispatcher);
    config = app.get(ConfigService);

    queue = new Queue('outbox-events', {
      prefix: 'sb-travels',
      connection: {
        host: config.getOrThrow<string>('REDIS_HOST'),
        port: config.get<number>('REDIS_PORT', 6380),
        maxRetriesPerRequest: 1,
      },
    });

    await queue.waitUntilReady();
  });

  it('persists and dispatches a transactional event', async () => {
    const event = await dataSource.transaction((manager) =>
      outbox.publish(manager, {
        eventType: 'test.created',
        aggregateType: 'test',
        aggregateId: randomUUID(),
        payload: { test: true },
      }),
    );

    createdIds.push(event.id);

    expect(event.status).toBe('pending');
    expect(await dispatcher.dispatchOne(event.id)).toBe(true);

    const saved = await dataSource
      .getRepository(OutboxEvent)
      .findOneByOrFail({ id: event.id });

    expect(saved.status).toBe('published');
    expect(await queue.getJob(event.id)).toBeDefined();
    expect(await dispatcher.dispatchOne(event.id)).toBe(false);
  });

  it('rolls back events with the business transaction', async () => {
    const aggregateId = randomUUID();

    await expect(
      dataSource.transaction(async (manager) => {
        await outbox.publish(manager, {
          eventType: 'test.rollback',
          aggregateType: 'test',
          aggregateId,
          payload: {},
        });

        throw new Error('Rollback test');
      }),
    ).rejects.toThrow('Rollback test');

    expect(
      await dataSource.getRepository(OutboxEvent).countBy({
        aggregateId,
      }),
    ).toBe(0);
  });

  it('rejects publishing outside a transaction', async () => {
    await expect(
      outbox.publish(dataSource.manager, {
        eventType: 'test.invalid',
        aggregateType: 'test',
        aggregateId: randomUUID(),
        payload: {},
      }),
    ).rejects.toThrow();
  });

  it('prevents concurrent duplicate dispatch', async () => {
    const event = await dataSource.transaction((manager) =>
      outbox.publish(manager, {
        eventType: 'test.concurrent',
        aggregateType: 'test',
        aggregateId: randomUUID(),
        payload: {},
      }),
    );

    createdIds.push(event.id);

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        dispatcher.dispatchOne(event.id),
      ),
    );

    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await queue.getJob(event.id)).toBeDefined();
  });

  it('executes a real BullMQ background job', async () => {
    const name = `integration-${randomUUID()}`;

    const connection = {
      host: config.getOrThrow<string>('REDIS_HOST'),
      port: config.get<number>('REDIS_PORT', 6380),
      maxRetriesPerRequest: null,
    };

    const testQueue = new Queue(name, { connection });

    const worker = new Worker(
      name,
      async (job) => ({
        result: job.data.value * 2,
      }),
      { connection },
    );

    try {
      await worker.waitUntilReady();

      const job = await testQueue.add('test', {
        value: 21,
      });

      let completed = false;

      for (let i = 0; i < 100; i++) {
        const current = await testQueue.getJob(job.id!);

        if (current && await current.isCompleted()) {
          expect(current.returnvalue).toEqual({
            result: 42,
          });

          completed = true;
          break;
        }

        await new Promise(
          (resolve) => setTimeout(resolve, 100),
        );
      }

      expect(completed).toBe(true);
    } finally {
      await worker.close();
      await testQueue.obliterate({ force: true });
      await testQueue.close();
    }
  });

  afterAll(async () => {
    try {
      if (queue) {
        for (const id of createdIds) {
          const job = await queue.getJob(id);

          if (job) {
            await job.remove();
          }
        }
      }

      if (dataSource?.isInitialized && createdIds.length) {
        await dataSource
          .getRepository(OutboxEvent)
          .delete(createdIds);
      }
    } finally {
      if (queue) {
        await queue.close();
      }

      if (app) {
        await app.close();
      }
    }
  });
});