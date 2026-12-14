import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { IdempotencyModule } from '../../infrastructure/idempotency/idempotency.module';
import { AuthModule } from '../auth/auth.module';
import { BookingEngineModule } from '../booking-engine/booking-engine.module';
import { FleetModule } from '../fleet/fleet.module';
import { PaymentException } from '../payments/entities';
import { AdminPaymentController, AdminReconciliationController } from './admin-payment.controller';
import { PaymentAdminService } from './payment-admin.service';
import { PaymentOrderService } from './payment-order.service';
import { PaymentReconciliationService } from './payment-reconciliation.service';
import { PaymentSettlementService } from './payment-settlement.service';
import { PaymentVerificationService } from './payment-verification.service';
import { PaymentWorkerService } from './payment-worker.service';
import { PaymentController } from './payment.controller';
import { paymentProviderFactory } from './provider.factory';
import { RefundExecutionService } from './refund-execution.service';
import { RefundService } from './refund.service';
import { AdminWebhookController, WebhookController } from './webhook.controller';
import { WebhookService } from './webhook.service';

/**
 * Phase 14: payments, refunds and reconciliation. Hand-written (raw SQL in transactions, like bookings). The booking module's
 * BookingConfirmationService and BookingChangeService are the ONLY way a booking becomes confirmed or a reschedule is applied; nothing here
 * writes a booking status. The provider is chosen by configuration and is OFF by default.
 */
@Module({
  imports: [TypeOrmModule.forFeature([PaymentException]), AuthModule, FleetModule, IdempotencyModule, BookingEngineModule],
  controllers: [PaymentController, WebhookController, AdminWebhookController, AdminPaymentController, AdminReconciliationController],
  providers: [paymentProviderFactory, PaymentOrderService, PaymentSettlementService, PaymentVerificationService, WebhookService, RefundExecutionService, RefundService, PaymentAdminService, PaymentReconciliationService, PaymentWorkerService],
  exports: [PaymentSettlementService, RefundService, PaymentWorkerService, PaymentOrderService, PaymentReconciliationService, WebhookService, RefundExecutionService],
})
export class PaymentEngineModule {}
