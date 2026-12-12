import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { QueueNames } from '../../jobs/queues/queue-names';
import { OutboxEvent } from './entities/outbox-event.entity';

@Injectable()
export class OutboxDispatcher {
  constructor(
    private readonly dataSource: DataSource,
    @InjectQueue(QueueNames.OUTBOX)
    private readonly queue: Queue,
  ) {}

  async dispatchOne(eventId?: string): Promise<boolean> {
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
            // Authentication email jobs carry (encrypted) token material: keep them only briefly.
            removeOnComplete: event.eventType.startsWith('auth.email.') ? { age: 3600 } : false,
            removeOnFail: event.eventType.startsWith('auth.email.') ? { age: 86400 } : false,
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