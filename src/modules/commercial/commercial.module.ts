import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { FleetModule } from '../fleet/fleet.module';
import { CatalogueAdminService } from './catalogue/catalogue-admin.service';
import { AdminCatalogueController } from './catalogue/admin-catalogue.controller';
import { CustomerCommercialController } from './customer/customer.controller';
import { CustomerCommercialService } from './customer/customer.service';
import { AdminPricingController } from './pricing/admin-pricing.controller';
import { PricingService } from './pricing/pricing.service';
import { PromotionAdminService } from './promotions/promotion-admin.service';
import { TariffAdminService } from './tariffs/tariff-admin.service';

/**
 * Phase 12: catalogue, routes and pricing. Hand-written (raw SQL in transactions, like the fleet module). Reuses FleetAuditService for the
 * audit trail and the transactional outbox. Phase 13 (bookings) consumes quotations; nothing here books, holds, pays or dispatches.
 */
@Module({
  imports: [AuthModule, FleetModule],
  controllers: [AdminCatalogueController, AdminPricingController, CustomerCommercialController],
  providers: [CatalogueAdminService, TariffAdminService, PromotionAdminService, PricingService, CustomerCommercialService],
  exports: [PricingService, PromotionAdminService],
})
export class CommercialModule {}
