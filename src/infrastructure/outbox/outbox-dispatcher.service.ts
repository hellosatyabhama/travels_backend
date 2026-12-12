import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { QueueNames } from '../../jobs/queues/queue-names';
import { OutboxEvent } from './entities/outbox-event.entity';
import { OutboxConsumerRegistry } from './outbox-consumers';

@Injectable()
export class OutboxDispatcher {
  constructor(
    private readonly dataSource: DataSource,
    @InjectQueue(QueueNames.OUTBOX)
    private readonly queue: Queue,
    private readonly registry: OutboxConsumerRegistry,
  ) {}

  /**
   * Publishes the oldest due event to the queue.
   *  - Scheduled use (no id): only event types that a registered consumer declares are considered. Events without a consumer
   *    stay `pending` and untouched in PostgreSQL (durable, replayable once a consumer exists), so they are neither lost nor
   *    retried in a loop, and never fill Redis.
   *  - Explicit `eventId` (operator replay, tests): that one event is dispatched regardless of routing. An unroutable job fails
   *    visibly in the queue (see OutboxRouter) rather than being completed silently.
   */
  async dispatchOne(eventId?: string): Promise<boolean> {
    const routed = this.registry.routedTypes();
    if (!eventId && !routed.length) return false;
    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(OutboxEvent);

      const query = repository
        .createQueryBuilder('event')
        .where('event.status = :status', {
          status: 'pending',
        })
        .andWhere('event.available_at <= NOW()')
        .orderBy('event.created_at', 'ASC')
        .addOrderBy('event.id', 'ASC')
        .setLock('pessimistic_write')
        .setOnLocked('skip_locked')
        .take(1);

      if (eventId) {
        query.andWhere('event.id = :id', { id: eventId });
      } else {
        query.andWhere('event.event_type IN (:...routed)', { routed });
      }

      const event = await query.getOne();

      if (!event) {
        return false;
      }

      try {
        await this.queue.add(
          event.eventType,
          {
            eventId: event.id,
            eventType: event.eventType,
            aggregateType: event.aggregateType,
            aggregateId: event.aggregateId,
            payload: event.payload,
          },
          {
            jobId: event.id,
            // PostgreSQL (outbox_events) is the durable record, so the Redis copy is only kept for troubleshooting and is ALWAYS
            // bounded. Authentication email jobs carry (encrypted) token material: keep them only briefly.
            removeOnComplete: event.eventType.startsWith('auth.email.') ? { age: 3600 } : { age: 86400, count: 1000 },
            removeOnFail: event.eventType.startsWith('auth.email.') ? { age: 86400 } : { age: 604800, count: 5000 },
          },
        );
      } catch {
        event.attempts += 1;
        event.lastError = 'Queue publication failed';

        event.status =
          event.attempts >= 10 ? 'failed' : 'pending';

        event.availableAt = new Date(
          Date.now() +
          Math.min(
            3600000,
            1000 * 2 ** event.attempts,
          ),
        );

        await repository.save(event);
        return false;
      }

      event.status = 'published';
      event.publishedAt = new Date();
      event.lastError = null;

      await repository.save(event);

      return true;
    });
  }
}