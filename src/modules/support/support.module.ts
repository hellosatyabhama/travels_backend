import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SupportCategory, SupportTicket, SupportTicketMessage, SupportTicketAssignment, SupportTicketStatusHistory, SupportTicketAttachment } from './entities';
import { SupportController } from './support.controller';
import { SupportService } from './support.service';

@Module({
  imports: [TypeOrmModule.forFeature([SupportCategory, SupportTicket, SupportTicketMessage, SupportTicketAssignment, SupportTicketStatusHistory, SupportTicketAttachment])],
  exports: [TypeOrmModule],
  controllers: [SupportController],
  providers: [SupportService]
})
export class SupportModule {}
