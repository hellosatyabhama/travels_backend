import { Global, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { ScheduleModule } from '@nestjs/schedule';
import { DatabaseModule } from '../../database/database.module';
import { QueueModule } from '../queue/queue.module';
import { QueueNames } from '../../jobs/queues/queue-names';
import { OutboxService } from './outbox.service';
import { OutboxDispatcher } from './outbox-dispatcher.service';
import { OutboxScheduler } from './outbox.scheduler';
import { OutboxConsumerRegistry, OutboxRouter } from './outbox-consumers';

@Global()
@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    QueueModule,
    ScheduleModule.forRoot(),
    BullModule.registerQueueAsync({
      name: QueueNames.OUTBOX,
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        prefix: 'sb-travels',
        connection: {
          host: config.getOrThrow<string>('REDIS_HOST'),
          port: config.get<number>('REDIS_PORT', 6380),
          maxRetriesPerRequest: 1,
          enableOfflineQueue: false,
          commandTimeout: 5000,
        },
        defaultJobOptions: {
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 2000,
          },
        },
      }),
    }),
  ],
  providers: [
    OutboxService,
    OutboxDispatcher,
    OutboxScheduler,
    OutboxConsumerRegistry,
    OutboxRouter,
  ],
  exports: [
    OutboxService,
    OutboxDispatcher,
    OutboxConsumerRegistry,
  ],
})
export class OutboxModule {}