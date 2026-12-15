// @db-gen:manual
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { IdempotencyModule } from '../../infrastructure/idempotency/idempotency.module';
import { AuthModule } from '../auth/auth.module';
import { FleetModule } from '../fleet/fleet.module';
import { SupportCategory, SupportTicket, SupportTicketMessage, SupportTicketAssignment, SupportTicketStatusHistory, SupportTicketAttachment } from './entities';
import { AdminSupportController, SupportController } from './support.controller';
import { SupportService } from './support.service';

/** Phase 15.8: support tickets. Hand-written (raw SQL in transactions). Attachments are deferred (see decision DX-20). */
@Module({
  imports: [TypeOrmModule.forFeature([SupportCategory, SupportTicket, SupportTicketMessage, SupportTicketAssignment, SupportTicketStatusHistory, SupportTicketAttachment]), AuthModule, FleetModule, IdempotencyModule],
  exports: [TypeOrmModule, SupportService],
  controllers: [SupportController, AdminSupportController],
  providers: [SupportService],
})
export class SupportModule {}
