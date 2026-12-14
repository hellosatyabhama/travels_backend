// @db-gen:manual
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { CustomerProfile, CustomerStatusHistory, CustomerPreference, AccountDeletionRequest } from './entities';
import { CustomersController } from './customers.controller';
import { CustomersService } from './customers.service';
import { CustomerAuditService } from './customer-audit.service';
import { CustomerContextService } from './customer-context.service';
import { AdminCustomersController } from './admin/admin-customers.controller';
import { AdminCustomersService } from './admin/admin-customers.service';
import { ProfilePictureService } from './media/profile-picture.service';
import { ImageProcessingModule } from '../../infrastructure/images/image-processing.module';
import { ProfilePictureCleanupService } from './media/profile-picture-cleanup.service';
import { CustomerAddressService } from './self/customer-address.service';
import { CustomerConsentService } from './self/customer-consent.service';
import { CustomerLifecycleService } from './self/customer-lifecycle.service';
import { CustomerProfileService } from './self/customer-profile.service';
import { EmergencyContactService } from './self/emergency-contact.service';
import { MeController } from './self/me.controller';
import { MeAddressesController, MeConsentController, MeEmergencyContactsController, PublicLegalController } from './self/me-collections.controller';

/**
 * Customer domain. Hand-written (see @db-gen:manual): it owns customer-specific data and delegates identity,
 * credentials and sessions to AuthModule. Address, consent, upload and safety tables are reached through raw SQL scoped by
 * the authenticated customer, so those generated modules stay untouched.
 */
@Module({
  imports: [TypeOrmModule.forFeature([CustomerProfile, CustomerStatusHistory, CustomerPreference, AccountDeletionRequest]), AuthModule, ImageProcessingModule],
  exports: [TypeOrmModule, CustomerContextService, CustomerAuditService],
  controllers: [CustomersController, MeController, MeAddressesController, MeEmergencyContactsController, MeConsentController, PublicLegalController, AdminCustomersController],
  providers: [
    CustomersService, CustomerAuditService, CustomerContextService, CustomerProfileService, CustomerAddressService, EmergencyContactService,
    CustomerConsentService, CustomerLifecycleService, ProfilePictureService, ProfilePictureCleanupService, AdminCustomersService,
  ],
})
export class CustomersModule {}
