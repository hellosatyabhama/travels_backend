import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Refund, RefundTransaction, RefundStatusHistory } from './entities';
import { RefundsController } from './refunds.controller';
import { RefundsService } from './refunds.service';

@Module({
  imports: [TypeOrmModule.forFeature([Refund, RefundTransaction, RefundStatusHistory])],
  exports: [TypeOrmModule],
  controllers: [RefundsController],
  providers: [RefundsService]
})
export class RefundsModule {}
