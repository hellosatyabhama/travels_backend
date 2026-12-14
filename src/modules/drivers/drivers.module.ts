// @db-gen:manual
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DocumentsModule } from '../documents/documents.module';
import { FleetModule } from '../fleet/fleet.module';
import { DriverProfile, DriverStatusHistory, DriverVehicleAssignment, LicenceVehicleClassRule } from './entities';
import { DriversController } from './drivers.controller';
import { DriversService } from './drivers.service';
import { DriverSelfController } from './self/driver-self.controller';
import { DriverSelfService } from './self/driver-self.service';
import { AdminDriversController } from './admin/admin-drivers.controller';
import { AdminDriversService } from './admin/admin-drivers.service';
import { AdminDriverDocumentsController } from './admin/admin-driver-documents.controller';
import { AdminDriverVehiclesController } from './admin/admin-driver-vehicles.controller';
import { AdminDriverVehiclesService } from './admin/admin-driver-vehicles.service';
import { DriverAvailabilityController } from './self/driver-availability.controller';
import { DriverAvailabilityService } from './self/driver-availability.service';
import { LicenceRulesController } from './admin/licence-rules.controller';
import { LicenceRulesService } from './admin/licence-rules.service';

@Module({
  imports: [TypeOrmModule.forFeature([DriverProfile, DriverStatusHistory, DriverVehicleAssignment, LicenceVehicleClassRule]), FleetModule, DocumentsModule],
  exports: [TypeOrmModule, DriverSelfService, AdminDriversService],
  controllers: [DriversController, DriverSelfController, AdminDriversController, AdminDriverDocumentsController, AdminDriverVehiclesController, LicenceRulesController, DriverAvailabilityController],
  providers: [DriversService, DriverSelfService, AdminDriversService, AdminDriverVehiclesService, LicenceRulesService, DriverAvailabilityService],
})
export class DriversModule {}
