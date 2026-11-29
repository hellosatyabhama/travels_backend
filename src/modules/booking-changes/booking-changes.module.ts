import { Module } from '@nestjs/common';
import { BookingChangesController } from './booking-changes.controller';
import { BookingChangesService } from './booking-changes.service';

@Module({
  controllers: [BookingChangesController],
  providers: [BookingChangesService]
})
export class BookingChangesModule {}
