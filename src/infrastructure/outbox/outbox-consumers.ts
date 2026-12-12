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

  register(consumer: OutboxConsumer): void {
    for (const t of consumer.eventTypes) {
      const existing = this.consumers.get(t);
      if (existing && existing.name !== consumer.name) throw new Error(`outbox event type ${t} already has consumer ${existing.name}`);
      this.consumers.set(t, consumer);
    }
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

/** The single BullMQ worker of the outbox queue; hands each job to the consumer that declared its event type. */
@Injectable()
export class OutboxRouter implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(OutboxRouter.name);
  private worker?: Worker;

  constructor(private readonly registry: OutboxConsumerRegistry, private readonly config: ConfigService) {}

  onApplicationBootstrap(): void {
    if (!this.registry.enabledConsumers().length) return; // nothing to run in this process
    this.worker = new Worker<OutboxJobData>(QueueNames.OUTBOX, (job) => this.route(job), {
      prefix: 'sb-travels',
      concurrency: 2,
      connection: { host: this.config.getOrThrow<string>('REDIS_HOST'), port: this.config.get<number>('REDIS_PORT', 6380), maxRetriesPerRequest: null },
    });
    this.worker.on('error', () => this.logger.error('outbox worker error'));
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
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
