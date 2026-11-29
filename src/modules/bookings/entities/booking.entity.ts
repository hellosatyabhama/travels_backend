// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn, VersionColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { BookingBookingSource, BookingBookingStatus, BookingGuaranteeType, BookingPaymentStatus } from '../enums/bookings.enum';
import { CustomerProfile } from '../../customers/entities/customer-profile.entity';
import { PolicyVersion } from '../../policies/entities/policy-version.entity';
import { Quote } from '../../quotes/entities/quote.entity';
import { ServiceArea } from '../../service-areas/entities/service-area.entity';
import { ServiceType } from '../../catalogue/entities/service-type.entity';
import { TariffVersion } from '../../tariffs/entities/tariff-version.entity';
import { User } from '../../users/entities/user.entity';
import { VehicleCategory } from '../../vehicle-categories/entities/vehicle-category.entity';

/** Booking aggregate root. Booking state only: payment, assignment and trip states live in their own tables. */
@Entity('bookings')
export class Booking {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'booking_number', type: 'varchar', length: 20 })
  bookingNumber: string;

  @Column({ name: 'customer_id', type: 'uuid' })
  customerId: string;

  @ManyToOne(() => CustomerProfile, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'customer_id', foreignKeyConstraintName: 'fk_bookings_customer_id' })
  customer: Relation<CustomerProfile>;

  @Column({ name: 'created_by_user_id', type: 'uuid', nullable: true })
  createdByUserId: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'created_by_user_id', foreignKeyConstraintName: 'fk_bookings_created_by_user_id' })
  createdByUser: Relation<User> | null;

  @Column({ name: 'quote_id', type: 'uuid' })
  quoteId: string;

  @ManyToOne(() => Quote, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'quote_id', foreignKeyConstraintName: 'fk_bookings_quote_id' })
  quote: Relation<Quote>;

  @Column({ name: 'service_type_id', type: 'uuid' })
  serviceTypeId: string;

  @ManyToOne(() => ServiceType, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'service_type_id', foreignKeyConstraintName: 'fk_bookings_service_type_id' })
  serviceType: Relation<ServiceType>;

  @Column({ name: 'service_area_id', type: 'uuid' })
  serviceAreaId: string;

  @ManyToOne(() => ServiceArea, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'service_area_id', foreignKeyConstraintName: 'fk_bookings_service_area_id' })
  serviceArea: Relation<ServiceArea>;

  @Column({ name: 'vehicle_category_id', type: 'uuid' })
  vehicleCategoryId: string;

  @ManyToOne(() => VehicleCategory, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'vehicle_category_id', foreignKeyConstraintName: 'fk_bookings_vehicle_category_id' })
  vehicleCategory: Relation<VehicleCategory>;

  @Column({ name: 'guarantee_type', type: 'text' })
  guaranteeType: BookingGuaranteeType;

  @Column({ name: 'booking_source', type: 'text' })
  bookingSource: BookingBookingSource;

  @Column({ name: 'booking_status', type: 'text' })
  bookingStatus: BookingBookingStatus;

  @Column({ name: 'payment_status', type: 'text' })
  paymentStatus: BookingPaymentStatus;

  @Column({ name: 'passenger_count', type: 'smallint' })
  passengerCount: number;

  @Column({ name: 'large_luggage_count', type: 'smallint' })
  largeLuggageCount: number;

  @Column({ name: 'small_luggage_count', type: 'smallint' })
  smallLuggageCount: number;

  @Column({ name: 'scheduled_start_at', type: 'timestamptz' })
  scheduledStartAt: Date;

  @Column({ name: 'scheduled_end_at', type: 'timestamptz' })
  scheduledEndAt: Date;

  @Column({ name: 'business_timezone', type: 'varchar', length: 64 })
  businessTimezone: string;

  @Column({ name: 'service_period', type: 'tstzrange', insert: false, update: false })
  servicePeriod: string;

  @Column({ name: 'tariff_version_id', type: 'uuid' })
  tariffVersionId: string;

  @ManyToOne(() => TariffVersion, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'tariff_version_id', foreignKeyConstraintName: 'fk_bookings_tariff_version_id' })
  tariffVersion: Relation<TariffVersion>;

  @Column({ name: 'cancellation_policy_version_id', type: 'uuid' })
  cancellationPolicyVersionId: string;

  @ManyToOne(() => PolicyVersion, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'cancellation_policy_version_id', foreignKeyConstraintName: 'fk_bookings_cancellation_policy_version_id' })
  cancellationPolicyVersion: Relation<PolicyVersion>;

  @Column({ name: 'rescheduling_policy_version_id', type: 'uuid', nullable: true })
  reschedulingPolicyVersionId: string | null;

  @ManyToOne(() => PolicyVersion, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'rescheduling_policy_version_id', foreignKeyConstraintName: 'fk_bookings_rescheduling_policy_version_id' })
  reschedulingPolicyVersion: Relation<PolicyVersion> | null;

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

  @Column({ name: 'special_instructions', type: 'text', nullable: true })
  specialInstructions: string | null;

  @Column({ name: 'confirmed_at', type: 'timestamptz', nullable: true })
  confirmedAt: Date | null;

  @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true })
  cancelledAt: Date | null;

  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @VersionColumn({ name: 'version' })
  version: number;
}
