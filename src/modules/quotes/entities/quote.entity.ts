// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { QuoteGuaranteeType, QuoteStatus } from '../enums/quotes.enum';
import { PolicyVersion } from '../../policies/entities/policy-version.entity';
import { Promotion } from '../../promotions/entities/promotion.entity';
import { Route } from '../../routes/entities/route.entity';
import { SearchRequest } from '../../searches/entities/search-request.entity';
import { ServiceArea } from '../../service-areas/entities/service-area.entity';
import { ServiceType } from '../../catalogue/entities/service-type.entity';
import { TariffVersion } from '../../tariffs/entities/tariff-version.entity';
import { TravelPackage } from '../../packages/entities/travel-package.entity';
import { User } from '../../users/entities/user.entity';
import { VehicleCategory } from '../../vehicle-categories/entities/vehicle-category.entity';

/** Immutable priced offer. Reproducible from tariff/policy versions and the pricing snapshot. */
@Entity('quotes')
export class Quote {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'fk_quotes_user_id' })
  user: Relation<User>;

  @Column({ name: 'search_request_id', type: 'uuid', nullable: true })
  searchRequestId: string | null;

  @ManyToOne(() => SearchRequest, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'search_request_id', foreignKeyConstraintName: 'fk_quotes_search_request_id' })
  searchRequest: Relation<SearchRequest> | null;

  @Column({ name: 'service_type_id', type: 'uuid' })
  serviceTypeId: string;

  @ManyToOne(() => ServiceType, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'service_type_id', foreignKeyConstraintName: 'fk_quotes_service_type_id' })
  serviceType: Relation<ServiceType>;

  @Column({ name: 'service_area_id', type: 'uuid' })
  serviceAreaId: string;

  @ManyToOne(() => ServiceArea, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'service_area_id', foreignKeyConstraintName: 'fk_quotes_service_area_id' })
  serviceArea: Relation<ServiceArea>;

  @Column({ name: 'vehicle_category_id', type: 'uuid' })
  vehicleCategoryId: string;

  @ManyToOne(() => VehicleCategory, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'vehicle_category_id', foreignKeyConstraintName: 'fk_quotes_vehicle_category_id' })
  vehicleCategory: Relation<VehicleCategory>;

  @Column({ name: 'package_id', type: 'uuid', nullable: true })
  packageId: string | null;

  @ManyToOne(() => TravelPackage, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'package_id', foreignKeyConstraintName: 'fk_quotes_package_id' })
  package: Relation<TravelPackage> | null;

  @Column({ name: 'route_id', type: 'uuid', nullable: true })
  routeId: string | null;

  @ManyToOne(() => Route, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'route_id', foreignKeyConstraintName: 'fk_quotes_route_id' })
  route: Relation<Route> | null;

  @Column({ name: 'guarantee_type', type: 'text' })
  guaranteeType: QuoteGuaranteeType;

  @Column({ name: 'pickup_at', type: 'timestamptz' })
  pickupAt: Date;

  @Column({ name: 'estimated_end_at', type: 'timestamptz' })
  estimatedEndAt: Date;

  @Column({ name: 'passenger_count', type: 'smallint' })
  passengerCount: number;

  @Column({ name: 'large_luggage_count', type: 'smallint' })
  largeLuggageCount: number;

  @Column({ name: 'small_luggage_count', type: 'smallint' })
  smallLuggageCount: number;

  @Column({ name: 'estimated_distance_km', type: 'numeric', precision: 9, scale: 2, nullable: true })
  estimatedDistanceKm: string | null;

  @Column({ name: 'estimated_duration_minutes', type: 'integer', nullable: true })
  estimatedDurationMinutes: number | null;

  @Column({ name: 'tariff_version_id', type: 'uuid' })
  tariffVersionId: string;

  @ManyToOne(() => TariffVersion, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'tariff_version_id', foreignKeyConstraintName: 'fk_quotes_tariff_version_id' })
  tariffVersion: Relation<TariffVersion>;

  @Column({ name: 'cancellation_policy_version_id', type: 'uuid' })
  cancellationPolicyVersionId: string;

  @ManyToOne(() => PolicyVersion, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'cancellation_policy_version_id', foreignKeyConstraintName: 'fk_quotes_cancellation_policy_version_id' })
  cancellationPolicyVersion: Relation<PolicyVersion>;

  @Column({ name: 'rescheduling_policy_version_id', type: 'uuid', nullable: true })
  reschedulingPolicyVersionId: string | null;

  @ManyToOne(() => PolicyVersion, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'rescheduling_policy_version_id', foreignKeyConstraintName: 'fk_quotes_rescheduling_policy_version_id' })
  reschedulingPolicyVersion: Relation<PolicyVersion> | null;

  @Column({ name: 'promotion_id', type: 'uuid', nullable: true })
  promotionId: string | null;

  @ManyToOne(() => Promotion, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'promotion_id', foreignKeyConstraintName: 'fk_quotes_promotion_id' })
  promotion: Relation<Promotion> | null;

  @Column({ name: 'currency', type: 'char', length: 3 })
  currency: string;

  @Column({ name: 'subtotal_minor', type: 'bigint', transformer: bigintTransformer })
  subtotalMinor: bigint;

  @Column({ name: 'discount_minor', type: 'bigint', transformer: bigintTransformer })
  discountMinor: bigint;

  @Column({ name: 'tax_minor', type: 'bigint', transformer: bigintTransformer })
  taxMinor: bigint;

  @Column({ name: 'total_minor', type: 'bigint', transformer: bigintTransformer })
  totalMinor: bigint;

  @Column({ name: 'amount_due_now_minor', type: 'bigint', transformer: bigintTransformer })
  amountDueNowMinor: bigint;

  @Column({ name: 'status', type: 'text' })
  status: QuoteStatus;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt: Date;

  @Column({ name: 'accepted_at', type: 'timestamptz', nullable: true })
  acceptedAt: Date | null;

  @Column({ name: 'price_hash', type: 'char', length: 64 })
  priceHash: string;

  @Column({ name: 'pricing_snapshot', type: 'jsonb' })
  pricingSnapshot: Record<string, unknown>;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
