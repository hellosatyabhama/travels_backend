import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { OutboxEvent } from './entities/outbox-event.entity';

export interface PublishEventInput {
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
}

@Injectable()
export class OutboxService {
  async publish(
    manager: EntityManager,
    input: PublishEventInput,
  ): Promise<OutboxEvent> {
    if (!manager.queryRunner?.isTransactionActive) {
      throw new Error(
        'Outbox events must be published inside an active transaction',
      );
    }

    const repository = manager.getRepository(OutboxEvent);

    const event = repository.create({
      ...input,
      status: 'pending',
      attempts: 0,
      availableAt: new Date(),
      publishedAt: null,
      lastError: null,
    });

    return repository.save(event);
  }
}