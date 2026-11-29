import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SafetyIncident, SafetyIncidentEvent, SosAlert, EmergencyContact } from './entities';
import { SafetyController } from './safety.controller';
import { SafetyService } from './safety.service';

@Module({
  imports: [TypeOrmModule.forFeature([SafetyIncident, SafetyIncidentEvent, SosAlert, EmergencyContact])],
  exports: [TypeOrmModule],
  controllers: [SafetyController],
  providers: [SafetyService]
})
export class SafetyModule {}
