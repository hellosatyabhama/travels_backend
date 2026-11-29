import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PaymentOrder, PaymentAttempt, PaymentTransaction, PaymentAllocation, PaymentStatusHistory } from './entities';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';

@Module({
  imports: [TypeOrmModule.forFeature([PaymentOrder, PaymentAttempt, PaymentTransaction, PaymentAllocation, PaymentStatusHistory])],
  exports: [TypeOrmModule],
  controllers: [PaymentsController],
  providers: [PaymentsService]
})
export class PaymentsModule {}
