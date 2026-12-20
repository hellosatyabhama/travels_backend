// @db-gen:manual
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PaymentReconciliation, ReconciliationItem, FinancialReconciliationRun, FinancialException } from './entities';
import { ReconciliationController } from './reconciliation.controller';
import { ReconciliationService } from './reconciliation.service';

@Module({
  imports: [TypeOrmModule.forFeature([PaymentReconciliation, ReconciliationItem, FinancialReconciliationRun, FinancialException])],
  exports: [TypeOrmModule, ReconciliationService],
  controllers: [ReconciliationController],
  providers: [ReconciliationService],
})
export class ReconciliationModule {}
