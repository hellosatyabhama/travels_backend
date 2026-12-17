// @db-gen:manual
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { TypeOrmModule } from '@nestjs/typeorm';
import { QueueNames } from '../../jobs/queues/queue-names';
import { AuthModule } from '../auth/auth.module';
import { NotificationTemplate, NotificationTemplateVersion, Notification, NotificationDeliveryAttempt, NotificationPreference, DeviceToken, NotificationEvent, NotificationEventLedger, NotificationOrchestratorState } from './entities';
import { DeliveryQueue } from './delivery/delivery-queue.service';
import { DeliveryService } from './delivery/delivery.service';
import { ProviderRegistry } from './delivery/provider-registry';
import { RecoveryService } from './delivery/recovery.service';
import { DevicesService } from './devices.service';
import { InboxService } from './inbox.service';
import { NotificationAdminService } from './notification-admin.service';
import { NotificationFacts } from './notification-facts.service';
import { NotificationsConfig } from './notifications.config';
import { AdminNotificationsController, NotificationsController } from './notifications.controller';
import { NotificationsGateway } from './notifications.gateway';
import { Orchestrator } from './orchestrator.service';
import { PreferencesService } from './preferences.service';
import { NotificationBus } from './realtime.bus';
import { RecipientResolver } from './recipient-resolver.service';
import { TemplatesService } from './templates.service';

/** Publisher side of the per-channel queues: Redis must never stall a request or a transaction, so commands fail fast instead of waiting for a reconnect. */
const channelQueue = (name: string) => BullModule.registerQueueAsync({
  name, imports: [ConfigModule], inject: [ConfigService],
  useFactory: (c: ConfigService) => ({
    prefix: c.get<string>('QUEUE_PREFIX', 'sb-travels'),
    connection: { host: c.getOrThrow<string>('REDIS_HOST'), port: c.get<number>('REDIS_PORT', 6380), maxRetriesPerRequest: 1, enableOfflineQueue: false, commandTimeout: 5000 },
  }),
});

@Module({
  imports: [
    TypeOrmModule.forFeature([NotificationTemplate, NotificationTemplateVersion, Notification, NotificationDeliveryAttempt, NotificationPreference, DeviceToken, NotificationEvent, NotificationEventLedger, NotificationOrchestratorState]),
    AuthModule,
    channelQueue(QueueNames.NOTIFICATIONS_PUSH), channelQueue(QueueNames.NOTIFICATIONS_EMAIL), channelQueue(QueueNames.NOTIFICATIONS_SMS), channelQueue(QueueNames.NOTIFICATIONS_WHATSAPP),
  ],
  exports: [TypeOrmModule, NotificationsConfig, ProviderRegistry, DeliveryService, DeliveryQueue, Orchestrator, RecoveryService, NotificationBus, InboxService],
  controllers: [NotificationsController, AdminNotificationsController],
  providers: [
    NotificationsConfig, ProviderRegistry, NotificationFacts, RecipientResolver, NotificationBus, DeliveryService, DeliveryQueue, RecoveryService, Orchestrator,
    InboxService, PreferencesService, DevicesService, TemplatesService, NotificationAdminService, NotificationsGateway,
  ],
})
export class NotificationsModule {}
