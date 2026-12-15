// @db-gen:manual
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AssignmentsModule } from '../assignments/assignments.module';
import { AuthModule } from '../auth/auth.module';
import { FleetModule } from '../fleet/fleet.module';
import { DispatchRequest, DispatchAttempt } from './entities';
import { DispatchController } from './dispatch.controller';
import { DispatchMatchingService } from './dispatch-matching.service';
import { DispatchQueueService } from './dispatch-queue.service';

/** Phase 15.1/15.2: the administrative queue and the candidate service. Reads only; assignments are created by AssignmentsService. */
@Module({
  imports: [TypeOrmModule.forFeature([DispatchRequest, DispatchAttempt]), AuthModule, FleetModule, AssignmentsModule],
  exports: [TypeOrmModule, DispatchQueueService, DispatchMatchingService],
  controllers: [DispatchController],
  providers: [DispatchQueueService, DispatchMatchingService],
})
export class DispatchModule {}
