// @db-gen:manual
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { FleetModule } from '../fleet/fleet.module';
import { Trip, TripStop, TripEvent, TripStatusHistory, TripExpense, TripCompletionRecord } from './entities';
import { PickupCodeService } from './pickup-code.service';
import { AdminTripsController, CustomerTripsController, DriverTripsController } from './trips.controller';
import { TripsService } from './trips.service';

/** Phase 15.5-15.7: trip lifecycle, pickup verification and completion evidence. Hand-written (raw SQL in transactions). */
@Module({
  imports: [TypeOrmModule.forFeature([Trip, TripStop, TripEvent, TripStatusHistory, TripExpense, TripCompletionRecord]), AuthModule, FleetModule],
  exports: [TypeOrmModule, TripsService, PickupCodeService],
  controllers: [DriverTripsController, CustomerTripsController, AdminTripsController],
  providers: [TripsService, PickupCodeService],
})
export class TripsModule {}
