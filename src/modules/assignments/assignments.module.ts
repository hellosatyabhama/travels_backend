// @db-gen:manual
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { IdempotencyModule } from '../../infrastructure/idempotency/idempotency.module';
import { AuthModule } from '../auth/auth.module';
import { FleetModule } from '../fleet/fleet.module';
import { DispatchReadinessService } from '../dispatch/dispatch-readiness.service';
import { BookingAssignment, AssignmentStatusHistory } from './entities';
import { AssignmentsController } from './assignments.controller';
import { AssignmentsService } from './assignments.service';
import { AssignmentExpiryWorker } from './assignment-expiry.worker';

/** Phase 15: hand-written (raw SQL in transactions, like bookings and payments). The database guards are the last line of defence. */
@Module({
  imports: [TypeOrmModule.forFeature([BookingAssignment, AssignmentStatusHistory]), AuthModule, FleetModule, IdempotencyModule],
  exports: [TypeOrmModule, AssignmentsService, DispatchReadinessService],
  controllers: [AssignmentsController],
  providers: [AssignmentsService, DispatchReadinessService, AssignmentExpiryWorker],
})
export class AssignmentsModule {}
