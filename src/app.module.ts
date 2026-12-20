import { SensitiveDataModule } from './infrastructure/sensitive/sensitive-data.module';
import { DatabaseModule } from './database/database.module';
import { ConfigModule } from '@nestjs/config';
import { envValidationSchema } from './config/env.validation';
import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { RolesModule } from './modules/roles/roles.module';
import { SessionsModule } from './modules/sessions/sessions.module';
import { CustomersModule } from './modules/customers/customers.module';
import { AddressesModule } from './modules/addresses/addresses.module';
import { ConsentModule } from './modules/consent/consent.module';
import { CatalogueModule } from './modules/catalogue/catalogue.module';
import { ServiceAreasModule } from './modules/service-areas/service-areas.module';
import { PlacesModule } from './modules/places/places.module';
import { RoutesModule } from './modules/routes/routes.module';
import { VehicleCategoriesModule } from './modules/vehicle-categories/vehicle-categories.module';
import { PackagesModule } from './modules/packages/packages.module';
import { SearchesModule } from './modules/searches/searches.module';
import { PricingModule } from './modules/pricing/pricing.module';
import { TariffsModule } from './modules/tariffs/tariffs.module';
import { PoliciesModule } from './modules/policies/policies.module';
import { PromotionsModule } from './modules/promotions/promotions.module';
import { QuotesModule } from './modules/quotes/quotes.module';
import { BookingsModule } from './modules/bookings/bookings.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { BookingChangesModule } from './modules/booking-changes/booking-changes.module';
import { CancellationsModule } from './modules/cancellations/cancellations.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { RefundsModule } from './modules/refunds/refunds.module';
import { ReconciliationModule } from './modules/reconciliation/reconciliation.module';
import { FleetModule } from './modules/fleet/fleet.module';
import { BookingEngineModule } from './modules/booking-engine/booking-engine.module';
import { PaymentEngineModule } from './modules/payment-engine/payment-engine.module';
import { CommercialModule } from './modules/commercial/commercial.module';
import { VehiclesModule } from './modules/vehicles/vehicles.module';
import { DriversModule } from './modules/drivers/drivers.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { AvailabilityModule } from './modules/availability/availability.module';
import { DispatchModule } from './modules/dispatch/dispatch.module';
import { AssignmentsModule } from './modules/assignments/assignments.module';
import { TripsModule } from './modules/trips/trips.module';
import { TrackingModule } from './modules/tracking/tracking.module';
import { BillingModule } from './modules/billing/billing.module';
import { FinanceCoreModule } from './modules/finance/finance-core.module';
import { InvoicesModule } from './modules/invoices/invoices.module';
import { EarningsModule } from './modules/earnings/earnings.module';
import { PayoutsModule } from './modules/payouts/payouts.module';
import { SupportModule } from './modules/support/support.module';
import { SafetyModule } from './modules/safety/safety.module';
import { ReviewsModule } from './modules/reviews/reviews.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { AdminModule } from './modules/admin/admin.module';
import { ReportsModule } from './modules/reports/reports.module';
import { AuditModule } from './modules/audit/audit.module';
import { SettingsModule } from './modules/settings/settings.module';
import { CmsModule } from './modules/cms/cms.module';
import { EnquiriesModule } from './modules/enquiries/enquiries.module';
import { UploadsModule } from './modules/uploads/uploads.module';
import { WebhooksModule } from './modules/webhooks/webhooks.module';
import { HealthModule } from './modules/health/health.module';
import { RedisModule } from './infrastructure/redis/redis.module';
import { QueueModule } from './infrastructure/queue/queue.module';
import { StorageModule } from './infrastructure/storage/storage.module';
import { LoggerModule } from './infrastructure/logger/logger.module';
import { OutboxModule } from './infrastructure/outbox/outbox.module';
import { CacheModule } from './infrastructure/cache/cache.module';
import { SecurityModule } from './infrastructure/security/security.module';
import { IdempotencyModule } from './infrastructure/idempotency/idempotency.module';


@Module({
  imports: [
    SensitiveDataModule,
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: (config: Record<string, unknown>) => {
        const { error, value } = envValidationSchema.validate(config, { abortEarly: false });
        if (error) { throw new Error(error.message); }
        return value;
      },
    }),
    AuthModule,
    UsersModule,
    RolesModule,
    SessionsModule,
    CustomersModule,
    AddressesModule,
    ConsentModule,
    CatalogueModule,
    ServiceAreasModule,
    PlacesModule,
    RoutesModule,
    VehicleCategoriesModule,
    PackagesModule,
    SearchesModule,
    PricingModule,
    TariffsModule,
    PoliciesModule,
    PromotionsModule,
    QuotesModule,
    BookingsModule,
    InventoryModule,
    BookingChangesModule,
    CancellationsModule,
    PaymentsModule,
    RefundsModule,
    FinanceCoreModule,
    ReconciliationModule,
    FleetModule,
    CommercialModule,
    BookingEngineModule,
    PaymentEngineModule,
    VehiclesModule,
    DriversModule,
    DocumentsModule,
    AvailabilityModule,
    DispatchModule,
    AssignmentsModule,
    TripsModule,
    TrackingModule,
    BillingModule,
    InvoicesModule,
    EarningsModule,
    PayoutsModule,
    SupportModule,
    SafetyModule,
    ReviewsModule,
    NotificationsModule,
    AdminModule,
    ReportsModule,
    AuditModule,
    SettingsModule,
    CmsModule,
    EnquiriesModule,
    UploadsModule,
    WebhooksModule,
    HealthModule,
    DatabaseModule,    RedisModule,
    QueueModule,
    StorageModule,
    LoggerModule,
    OutboxModule,
    CacheModule,
    SecurityModule,
    IdempotencyModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}



