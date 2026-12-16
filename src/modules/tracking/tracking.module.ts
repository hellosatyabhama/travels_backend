// @db-gen:manual
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { FleetModule } from '../fleet/fleet.module';
import { RedisModule } from '../../infrastructure/redis/redis.module';
import { DriverLocation, DriverLocationLatest, TrackingSession } from './entities';
import { LatestLocationCache } from './latest-location.cache';
import { LocationIngestService } from './location-ingest.service';
import { PartitionMaintenanceService } from './partition-maintenance.service';
import { TrackingAccessService } from './tracking-access.service';
import { TrackingEventsService } from './tracking-events.service';
import { TrackingQueryService } from './tracking-query.service';
import { TrackingSessionService } from './tracking-session.service';
import { AdminTrackingController, CustomerTrackingController, DriverTrackingController } from './tracking.controller';
import { TrackingConfig } from './tracking.config';
import { TrackingGateway } from './tracking.gateway';

@Module({
  imports: [TypeOrmModule.forFeature([TrackingSession, DriverLocation, DriverLocationLatest]), AuthModule, FleetModule, RedisModule],
  exports: [TypeOrmModule, TrackingEventsService, TrackingConfig],
  controllers: [DriverTrackingController, CustomerTrackingController, AdminTrackingController],
  providers: [TrackingConfig, LatestLocationCache, TrackingEventsService, PartitionMaintenanceService, TrackingSessionService, LocationIngestService, TrackingAccessService, TrackingQueryService, TrackingGateway],
})
export class TrackingModule {}
