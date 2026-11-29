import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Booking, BookingPassenger, BookingContact, BookingStop, BookingFareComponent, BookingStatusHistory, BookingPolicySnapshot, BookingRequirement, BookingNote } from './entities';
import { BookingsController } from './bookings.controller';
import { BookingsService } from './bookings.service';

@Module({
  imports: [TypeOrmModule.forFeature([Booking, BookingPassenger, BookingContact, BookingStop, BookingFareComponent, BookingStatusHistory, BookingPolicySnapshot, BookingRequirement, BookingNote])],
  exports: [TypeOrmModule],
  controllers: [BookingsController],
  providers: [BookingsService]
})
export class BookingsModule {}
