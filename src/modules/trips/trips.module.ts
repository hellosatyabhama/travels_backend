import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Trip, TripStop, TripEvent, TripStatusHistory, TripExpense, TripCompletionRecord } from './entities';
import { TripsController } from './trips.controller';
import { TripsService } from './trips.service';

@Module({
  imports: [TypeOrmModule.forFeature([Trip, TripStop, TripEvent, TripStatusHistory, TripExpense, TripCompletionRecord])],
  exports: [TypeOrmModule],
  controllers: [TripsController],
  providers: [TripsService]
})
export class TripsModule {}
