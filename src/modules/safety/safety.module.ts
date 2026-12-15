// @db-gen:manual
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { IdempotencyModule } from '../../infrastructure/idempotency/idempotency.module';
import { AuthModule } from '../auth/auth.module';
import { FleetModule } from '../fleet/fleet.module';
import { SafetyIncident, SafetyIncidentEvent, SosAlert, EmergencyContact } from './entities';
import { AdminSafetyController, SafetyController } from './safety.controller';
import { SafetyService } from './safety.service';

/** Phase 15.9: SOS, incidents and emergency contacts. A record and a queue, not an emergency service. Hand-written (raw SQL in transactions). */
@Module({
  imports: [TypeOrmModule.forFeature([SafetyIncident, SafetyIncidentEvent, SosAlert, EmergencyContact]), AuthModule, FleetModule, IdempotencyModule],
  exports: [TypeOrmModule, SafetyService],
  controllers: [SafetyController, AdminSafetyController],
  providers: [SafetyService],
})
export class SafetyModule {}
