// @db-gen:manual
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PayoutAccount, Payout, PayoutItem, PayoutTransaction, PayoutStatusHistory, Settlement, SettlementItem, PayoutProviderEvent } from './entities';
import { DestinationsService } from './destinations.service';
import { AdminPayoutsController, DriverPayoutsController, PartnerPayoutsController } from './payouts.controller';
import { PayoutWorker } from './payout-worker.service';
import { PayoutsService } from './payouts.service';
import { PayoutProviderRegistry } from './provider/payout-provider';
import { SettlementsService } from './settlements.service';

@Module({
  imports: [TypeOrmModule.forFeature([PayoutAccount, Payout, PayoutItem, PayoutTransaction, PayoutStatusHistory, Settlement, SettlementItem, PayoutProviderEvent])],
  exports: [TypeOrmModule, PayoutsService, SettlementsService, DestinationsService, PayoutProviderRegistry, PayoutWorker],
  controllers: [DriverPayoutsController, PartnerPayoutsController, AdminPayoutsController],
  providers: [PayoutsService, SettlementsService, DestinationsService, PayoutProviderRegistry, PayoutWorker],
})
export class PayoutsModule {}
