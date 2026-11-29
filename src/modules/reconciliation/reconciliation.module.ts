import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PaymentReconciliation, ReconciliationItem } from './entities';
import { ReconciliationController } from './reconciliation.controller';
import { ReconciliationService } from './reconciliation.service';

@Module({
  imports: [TypeOrmModule.forFeature([PaymentReconciliation, ReconciliationItem])],
  exports: [TypeOrmModule],
  controllers: [ReconciliationController],
  providers: [ReconciliationService]
})
export class ReconciliationModule {}
