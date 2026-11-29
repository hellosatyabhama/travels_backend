import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotificationTemplate, NotificationTemplateVersion, Notification, NotificationDeliveryAttempt, NotificationPreference, DeviceToken, NotificationEvent } from './entities';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

@Module({
  imports: [TypeOrmModule.forFeature([NotificationTemplate, NotificationTemplateVersion, Notification, NotificationDeliveryAttempt, NotificationPreference, DeviceToken, NotificationEvent])],
  exports: [TypeOrmModule],
  controllers: [NotificationsController],
  providers: [NotificationsService]
})
export class NotificationsModule {}
