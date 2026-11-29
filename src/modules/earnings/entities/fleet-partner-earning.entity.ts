// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { FleetPartnerEarningStatus } from '../enums/earnings.enum';
import { CommissionVersion } from './commission-version.entity';
import { DriverEarning } from './driver-earning.entity';
import { FleetPartner } from '../../fleet/entities/fleet-partner.entity';
import { Trip } from '../../trips/entities/trip.entity';

/** Per-trip fleet partner earning snapshot. */
@Entity('fleet_partner_earnings')
export class FleetPartnerEarning {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'fleet_partner_id', type: 'uuid' })
  fleetPartnerId: string;

  @ManyToOne(() => FleetPartner, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'fleet_partner_id', foreignKeyConstraintName: 'fk_fleet_partner_earnings_fleet_partner_id' })
  fleetPartner: Relation<FleetPartner>;

  @Column({ name: 'trip_id', type: 'uuid' })
  tripId: string;

  @ManyToOne(() => Trip, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'trip_id', foreignKeyConstraintName: 'fk_fleet_partner_earnings_trip_id' })
  trip: Relation<Trip>;

  @Column({ name: 'driver_earning_id', type: 'uuid', nullable: true })
  driverEarningId: string | null;

  @ManyToOne(() => DriverEarning, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'driver_earning_id', foreignKeyConstraintName: 'fk_fleet_partner_earnings_driver_earning_id' })
  driverEarning: Relation<DriverEarning> | null;

  @Column({ name: 'commission_version_id', type: 'uuid', nullable: true })
  commissionVersionId: string | null;

  @ManyToOne(() => CommissionVersion, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'commission_version_id', foreignKeyConstraintName: 'fk_fleet_partner_earnings_commission_version_id' })
  commissionVersion: Relation<CommissionVersion> | null;

  @Column({ name: 'bill_version', type: 'integer' })
  billVersion: number;

  @Column({ name: 'currency', type: 'char', length: 3 })
  currency: string;

  @Column({ name: 'gross_fare_minor', type: 'bigint', transformer: bigintTransformer })
  grossFareMinor: bigint;

  @Column({ name: 'commission_minor', type: 'bigint', transformer: bigintTransformer })
  commissionMinor: bigint;

  @Column({ name: 'adjustments_minor', type: 'bigint', transformer: bigintTransformer })
  adjustmentsMinor: bigint;

  @Column({ name: 'net_earning_minor', type: 'bigint', transformer: bigintTransformer })
  netEarningMinor: bigint;

  @Column({ name: 'status', type: 'text' })
  status: FleetPartnerEarningStatus;

  @Column({ name: 'earned_at', type: 'timestamptz' })
  earnedAt: Date;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
