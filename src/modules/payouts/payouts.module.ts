import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PayoutAccount, Payout, PayoutItem, PayoutTransaction, PayoutStatusHistory } from './entities';
import { PayoutsController } from './payouts.controller';
import { PayoutsService } from './payouts.service';

@Module({
  imports: [TypeOrmModule.forFeature([PayoutAccount, Payout, PayoutItem, PayoutTransaction, PayoutStatusHistory])],
  exports: [TypeOrmModule],
  controllers: [PayoutsController],
  providers: [PayoutsService]
})
export class PayoutsModule {}
