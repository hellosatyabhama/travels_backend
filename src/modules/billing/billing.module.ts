// @db-gen:manual
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BillingProfile, InvoiceSequence, TaxPolicyVersion } from './entities';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';

@Module({
  imports: [TypeOrmModule.forFeature([BillingProfile, InvoiceSequence, TaxPolicyVersion])],
  exports: [TypeOrmModule, BillingService],
  controllers: [BillingController],
  providers: [BillingService],
})
export class BillingModule {}
