import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TrackingSession, DriverLocation, DriverLocationLatest } from './entities';
import { TrackingController } from './tracking.controller';
import { TrackingService } from './tracking.service';

@Module({
  imports: [TypeOrmModule.forFeature([TrackingSession, DriverLocation, DriverLocationLatest])],
  exports: [TypeOrmModule],
  controllers: [TrackingController],
  providers: [TrackingService]
})
export class TrackingModule {}
