import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BookingChangeRequest, BookingChangeItem, BookingChangeHistory, BookingRescheduleRequest, BookingAdjustment } from './entities';
import { BookingChangesController } from './booking-changes.controller';
import { BookingChangesService } from './booking-changes.service';

@Module({
  imports: [TypeOrmModule.forFeature([BookingChangeRequest, BookingChangeItem, BookingChangeHistory, BookingRescheduleRequest, BookingAdjustment])],
  exports: [TypeOrmModule],
  controllers: [BookingChangesController],
  providers: [BookingChangesService]
})
export class BookingChangesModule {}
