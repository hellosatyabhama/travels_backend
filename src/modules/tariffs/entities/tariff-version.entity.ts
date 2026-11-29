// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { TariffVersionDistanceBasis, TariffVersionParkingHandling, TariffVersionStatus, TariffVersionTollHandling } from '../enums/tariffs.enum';
import { TariffPlan } from './tariff-plan.entity';
import { User } from '../../users/entities/user.entity';

/** Immutable-once-published tariff parameters. Quotes/bookings keep the version they accepted. */
@Entity('tariff_versions')
export class TariffVersion {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'tariff_plan_id', type: 'uuid' })
  tariffPlanId: string;

  @ManyToOne(() => TariffPlan, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'tariff_plan_id', foreignKeyConstraintName: 'fk_tariff_versions_tariff_plan_id' })
  tariffPlan: Relation<TariffPlan>;

  @Column({ name: 'version_number', type: 'integer' })
  versionNumber: number;

  @Column({ name: 'status', type: 'text' })
  status: TariffVersionStatus;

  @Column({ name: 'effective_from', type: 'timestamptz' })
  effectiveFrom: Date;

  @Column({ name: 'effective_until', type: 'timestamptz', nullable: true })
  effectiveUntil: Date | null;

  @Column({ name: 'currency', type: 'char', length: 3 })
  currency: string;

  @Column({ name: 'base_fare_minor', type: 'bigint', transformer: bigintTransformer })
  baseFareMinor: bigint;

  @Column({ name: 'per_km_minor', type: 'bigint', transformer: bigintTransformer })
  perKmMinor: bigint;

  @Column({ name: 'per_hour_minor', type: 'bigint', transformer: bigintTransformer })
  perHourMinor: bigint;

  @Column({ name: 'minimum_billing_minor', type: 'bigint', transformer: bigintTransformer })
  minimumBillingMinor: bigint;

  @Column({ name: 'included_km', type: 'integer', nullable: true })
  includedKm: number | null;

  @Column({ name: 'included_hours', type: 'integer', nullable: true })
  includedHours: number | null;

  @Column({ name: 'min_km_per_day', type: 'integer', nullable: true })
  minKmPerDay: number | null;

  @Column({ name: 'extra_km_minor', type: 'bigint', transformer: bigintTransformer })
  extraKmMinor: bigint;

  @Column({ name: 'extra_hour_minor', type: 'bigint', transformer: bigintTransformer })
  extraHourMinor: bigint;

  @Column({ name: 'driver_allowance_per_day_minor', type: 'bigint', transformer: bigintTransformer })
  driverAllowancePerDayMinor: bigint;

  @Column({ name: 'night_window_start', type: 'time', nullable: true })
  nightWindowStart: string | null;

  @Column({ name: 'night_window_end', type: 'time', nullable: true })
  nightWindowEnd: string | null;

  @Column({ name: 'night_charge_minor', type: 'bigint', transformer: bigintTransformer })
  nightChargeMinor: bigint;

  @Column({ name: 'waiting_free_minutes', type: 'integer' })
  waitingFreeMinutes: number;

  @Column({ name: 'waiting_per_minute_minor', type: 'bigint', transformer: bigintTransformer })
  waitingPerMinuteMinor: bigint;

  @Column({ name: 'toll_handling', type: 'text' })
  tollHandling: TariffVersionTollHandling;

  @Column({ name: 'parking_handling', type: 'text' })
  parkingHandling: TariffVersionParkingHandling;

  @Column({ name: 'distance_basis', type: 'text' })
  distanceBasis: TariffVersionDistanceBasis;

  @Column({ name: 'platform_fee_minor', type: 'bigint', transformer: bigintTransformer })
  platformFeeMinor: bigint;

  @Column({ name: 'published_at', type: 'timestamptz', nullable: true })
  publishedAt: Date | null;

  @Column({ name: 'published_by', type: 'uuid', nullable: true })
  publishedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'published_by', foreignKeyConstraintName: 'fk_tariff_versions_published_by' })
  publishedByRef: Relation<User> | null;

  @Column({ name: 'content_sha256', type: 'char', length: 64, nullable: true })
  contentSha256: string | null;

  @Column({ name: 'validity', type: 'tstzrange', insert: false, update: false })
  validity: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
