// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn, VersionColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { SettlementStatus } from '../enums/payouts.enum';
import { DriverProfile } from '../../drivers/entities/driver-profile.entity';
import { FleetPartner } from '../../fleet/entities/fleet-partner.entity';
import { User } from '../../users/entities/user.entity';

/** A settlement groups the available earnings of ONE beneficiary that are proposed for payment. Approval is maker-checker and freezes the amount. */
@Entity('settlements')
export class Settlement {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'settlement_reference', type: 'varchar', length: 30 })
  settlementReference: string;

  @Column({ name: 'driver_id', type: 'uuid', nullable: true })
  driverId: string | null;

  @ManyToOne(() => DriverProfile, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'driver_id', foreignKeyConstraintName: 'fk_settlements_driver_id' })
  driver: Relation<DriverProfile> | null;

  @Column({ name: 'fleet_partner_id', type: 'uuid', nullable: true })
  fleetPartnerId: string | null;

  @ManyToOne(() => FleetPartner, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'fleet_partner_id', foreignKeyConstraintName: 'fk_settlements_fleet_partner_id' })
  fleetPartner: Relation<FleetPartner> | null;

  @Column({ name: 'currency', type: 'char', length: 3 })
  currency: string;

  @Column({ name: 'status', type: 'text' })
  status: SettlementStatus;

  @Column({ name: 'total_minor', type: 'bigint', transformer: bigintTransformer })
  totalMinor: bigint;

  @Column({ name: 'item_count', type: 'integer' })
  itemCount: number;

  @Column({ name: 'created_by', type: 'uuid' })
  createdBy: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'created_by', foreignKeyConstraintName: 'fk_settlements_created_by' })
  createdByRef: Relation<User>;

  @Column({ name: 'approved_by', type: 'uuid', nullable: true })
  approvedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'approved_by', foreignKeyConstraintName: 'fk_settlements_approved_by' })
  approvedByRef: Relation<User> | null;

  @Column({ name: 'approved_at', type: 'timestamptz', nullable: true })
  approvedAt: Date | null;

  @Column({ name: 'closed_reason', type: 'text', nullable: true })
  closedReason: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @VersionColumn({ name: 'version' })
  version: number;
}
