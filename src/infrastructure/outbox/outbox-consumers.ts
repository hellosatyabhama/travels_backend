import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job, Worker } from 'bullmq';
import { QueueNames } from '../../jobs/queues/queue-names';

export interface OutboxJobData {
  eventId: string;
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
}

export interface OutboxConsumer {
  /** Stable name used in logs. */
  name: string;
  /** EXACT event types this consumer handles. The dispatcher only publishes event types that some consumer declares. */
  eventTypes: readonly string[];
  /** Whether THIS process runs the consumer. Declaring a consumer is independent of running it (API and worker processes can be split). */
  enabled: boolean;
  handle(job: Job<OutboxJobData>): Promise<void>;
}

/**
 * Declares which outbox event types have a consumer.
 *
 * Why this exists: BullMQ delivers any job on the shared outbox queue to ANY worker. A worker that does not recognise a job
 * and returns normally marks it completed, i.e. the event is silently lost while PostgreSQL says "published". The registry
 * lets the dispatcher publish only events somebody will really handle; every other event stays `pending` in PostgreSQL
 * (the durable record) and is dispatched automatically once a consumer for its type is registered.
 */
@Injectable()
export class OutboxConsumerRegistry {
  private readonly consumers = new Map<string, OutboxConsumer>();
  private readonly listeners: Array<(consumer: OutboxConsumer) => void> = [];

  /** Notified after every successful registration, so late registrants (any module hook order) are never missed. */
  onRegister(listener: (consumer: OutboxConsumer) => void): void {
    this.listeners.push(listener);
  }

  register(consumer: OutboxConsumer): void {
    for (const t of consumer.eventTypes) {
      const existing = this.consumers.get(t);
      if (existing && existing.name !== consumer.name) throw new Error(`outbox event type ${t} already has consumer ${existing.name}`);
      this.consumers.set(t, consumer);
    }
    for (const l of this.listeners) l(consumer);
  }

  /** Event types the dispatcher may publish. */
  routedTypes(): string[] {
    return [...this.consumers.keys()];
  }

  find(eventType: string): OutboxConsumer | undefined {
    return this.consumers.get(eventType);
  }

  enabledConsumers(): OutboxConsumer[] {
    return [...new Set(this.consumers.values())].filter((c) => c.enabled);
  }
}

/** Raised for a job nobody here can handle: it fails visibly (retained, bounded) instead of being completed silently. */
export class UnroutableOutboxEventError extends Error {
  constructor(eventType: string) {
    super(`no enabled outbox consumer for event type ${eventType}`);
    this.name = 'UnroutableOutboxEventError';
  }
}

/**
 * The single BullMQ worker of the outbox queue; hands each job to the consumer that declared its event type.
 *
 * Start-up is independent of Nest lifecycle-hook ordering: global modules (OutboxModule) run onApplicationBootstrap BEFORE
 * feature modules, so consumers may register after this router bootstraps. The worker is therefore started by whichever
 * comes first: bootstrap with an enabled consumer already present, or the first enabled consumer registering later.
 */
@Injectable()
export class OutboxRouter implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(OutboxRouter.name);
  private worker?: Worker;
  private readyPromise?: Promise<void>;
  private ready = false;
  private destroyed = false;

  constructor(private readonly registry: OutboxConsumerRegistry, private readonly config: ConfigService) {
    this.registry.onRegister((c) => {
      if (c.enabled) this.ensureWorker();
    });
  }

  async onApplicationBootstrap(): Promise<void> {
    this.ensureWorker();
    if (!this.worker) {
      this.logger.warn('outbox worker NOT started at bootstrap: no enabled consumer registered yet (it starts when one registers)');
      return;
    }
    // Bounded wait: never block application start-up on an unreachable Redis.
    await Promise.race([this.readyPromise, new Promise<void>((r) => setTimeout(r, 10_000).unref())]);
  }

  /** True once a worker exists in this process (it may still be connecting). */
  isRunning(): boolean {
    return !!this.worker && !this.destroyed;
  }

  /** True once the worker has connected to Redis and is consuming. */
  isReady(): boolean {
    return this.isRunning() && this.ready;
  }

  /** Idempotent: creates the worker at most once, only if an enabled consumer exists. */
  private ensureWorker(): void {
    if (this.worker || this.destroyed) return;
    const enabled = this.registry.enabledConsumers();
    if (!enabled.length) return;
    const worker = new Worker<OutboxJobData>(QueueNames.OUTBOX, (job) => this.route(job), {
      prefix: 'sb-travels', // intentionally fixed: must match the producer queue in outbox.module.ts
      concurrency: 2,
      connection: { host: this.config.getOrThrow<string>('REDIS_HOST'), port: this.config.get<number>('REDIS_PORT', 6380), maxRetriesPerRequest: null },
    });
    this.worker = worker;
    worker.on('error', () => this.logger.error('outbox worker error'));
    this.readyPromise = worker
      .waitUntilReady()
      .then(() => {
        this.ready = true;
        this.logger.log(`outbox worker ready queue=${QueueNames.OUTBOX} consumers=${enabled.map((c) => c.name).join(',')}`);
      })
      .catch(() => this.logger.error('outbox worker failed to become ready'));
  }

  async onModuleDestroy(): Promise<void> {
    this.destroyed = true;
    const w = this.worker;
    this.worker = undefined;
    this.ready = false;
    await w?.close(); // graceful: waits for in-flight jobs
  }

  async route(job: Job<OutboxJobData>): Promise<void> {
    const type = job.data?.eventType ?? job.name;
    const consumer = this.registry.find(type);
    if (!consumer || !consumer.enabled) {
      this.logger.error(`unroutable outbox event type=${type} attempt=${job.attemptsMade + 1}`);
      throw new UnroutableOutboxEventError(type);
    }
    await consumer.handle(job);
  }
}
