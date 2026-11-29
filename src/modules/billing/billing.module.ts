import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BillingProfile, InvoiceSequence } from './entities';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';

@Module({
  imports: [TypeOrmModule.forFeature([BillingProfile, InvoiceSequence])],
  exports: [TypeOrmModule],
  controllers: [BillingController],
  providers: [BillingService]
})
export class BillingModule {}
