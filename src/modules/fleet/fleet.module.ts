// @db-gen:manual
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FleetPartner, FleetPartnerUser, FleetPartnerAddress } from './entities';
import { FleetController } from './fleet.controller';
import { FleetService } from './fleet.service';
import { FleetAuditService } from './fleet-audit.service';
import { AdminPartnersController } from './partners/admin-partners.controller';
import { AdminPartnersService } from './partners/admin-partners.service';
import { AdminPartnerAddressesController } from './partners/admin-partner-addresses.controller';
import { AdminPartnerAddressesService } from './partners/admin-partner-addresses.service';
import { AdminVehiclesController } from './vehicles/admin-vehicles.controller';
import { AdminVehiclesService } from './vehicles/admin-vehicles.service';
import { AdminVehiclePhotosController } from './vehicles/admin-vehicle-photos.controller';
import { VehiclePhotosService } from './vehicles/vehicle-photos.service';
import { VehicleComplianceService } from './vehicles/vehicle-compliance.service';
import { DriverEligibilityService } from './drivers/driver-eligibility.service';
import { AdminVehicleDocumentPoliciesController } from './vehicles/admin-vehicle-document-policies.controller';
import { AdminVehicleDocumentPoliciesService } from './vehicles/admin-vehicle-document-policies.service';
import { AuthModule } from '../auth/auth.module';
import { AvailabilityController } from './availability/availability.controller';
import { AvailabilityService } from './availability/availability.service';
import { MaintenanceService } from './availability/maintenance.service';
import { ImageProcessingModule } from '../../infrastructure/images/image-processing.module';
import { AdminVehicleCategoriesController } from './categories/admin-vehicle-categories.controller';
import { AdminVehicleCategoriesService } from './categories/admin-vehicle-categories.service';

@Module({
  imports: [TypeOrmModule.forFeature([FleetPartner, FleetPartnerUser, FleetPartnerAddress]), ImageProcessingModule, AuthModule],
  exports: [TypeOrmModule, FleetAuditService, VehicleComplianceService, DriverEligibilityService],
  controllers: [FleetController, AdminPartnersController, AdminPartnerAddressesController, AdminVehicleCategoriesController, AdminVehiclesController, AdminVehiclePhotosController, AdminVehicleDocumentPoliciesController, AvailabilityController],
  providers: [FleetService, FleetAuditService, AdminPartnersService, AdminPartnerAddressesService, AdminVehicleCategoriesService, AdminVehiclesService, VehiclePhotosService, VehicleComplianceService, DriverEligibilityService, AvailabilityService, MaintenanceService, AdminVehicleDocumentPoliciesService],
})
export class FleetModule {}
