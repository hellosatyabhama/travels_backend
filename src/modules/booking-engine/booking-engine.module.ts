import { Module } from '@nestjs/common';
import { IdempotencyModule } from '../../infrastructure/idempotency/idempotency.module';
import { AuthModule } from '../auth/auth.module';
import { FleetModule } from '../fleet/fleet.module';
import { AdminBookingController } from './bookings/admin-booking.controller';
import { BookingCancellationService } from './bookings/booking-cancellation.service';
import { BookingChangeService } from './bookings/booking-change.service';
import { BookingConfirmationService } from './bookings/booking-confirmation.service';
import { BookingController } from './bookings/booking.controller';
import { BookingService } from './bookings/booking.service';
import { HoldExpiryService } from './inventory/hold-expiry.service';
import { InventoryService } from './inventory/inventory.service';
import { AdminPolicyController } from './policies/admin-policy.controller';
import { PolicyAdminService } from './policies/policy-admin.service';

/**
 * Phase 13: bookings and inventory. Hand-written (raw SQL in transactions, like the fleet and commercial modules). The payment phase imports
 * BookingConfirmationService.confirmAfterPayment and BookingChangeService.applyChange; nothing here takes payment, picks a vehicle or dispatches.
 */
@Module({
  imports: [AuthModule, FleetModule, IdempotencyModule],
  controllers: [BookingController, AdminBookingController, AdminPolicyController],
  providers: [PolicyAdminService, InventoryService, HoldExpiryService, BookingService, BookingCancellationService, BookingChangeService, BookingConfirmationService],
  exports: [BookingService, BookingConfirmationService, BookingChangeService, BookingCancellationService, InventoryService, PolicyAdminService],
})
export class BookingEngineModule {}
