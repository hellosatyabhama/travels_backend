// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { SettlementItemStatus } from '../enums/payouts.enum';
import { DriverEarning } from '../../earnings/entities/driver-earning.entity';
import { FleetPartnerEarning } from '../../earnings/entities/fleet-partner-earning.entity';
import { Settlement } from './settlement.entity';

/** Earnings included in a settlement. An earning can be in at most one ACTIVE settlement (partial unique indexes). */
@Entity('settlement_items')
export class SettlementItem {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'settlement_id', type: 'uuid' })
  settlementId: string;

  @ManyToOne(() => Settlement, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'settlement_id', foreignKeyConstraintName: 'fk_settlement_items_settlement_id' })
  settlement: Relation<Settlement>;

  @Column({ name: 'driver_earning_id', type: 'uuid', nullable: true })
  driverEarningId: string | null;

  @ManyToOne(() => DriverEarning, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'driver_earning_id', foreignKeyConstraintName: 'fk_settlement_items_driver_earning_id' })
  driverEarning: Relation<DriverEarning> | null;

  @Column({ name: 'fleet_partner_earning_id', type: 'uuid', nullable: true })
  fleetPartnerEarningId: string | null;

  @ManyToOne(() => FleetPartnerEarning, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'fleet_partner_earning_id', foreignKeyConstraintName: 'fk_settlement_items_fleet_partner_earning_id' })
  fleetPartnerEarning: Relation<FleetPartnerEarning> | null;

  @Column({ name: 'amount_minor', type: 'bigint', transformer: bigintTransformer })
  amountMinor: bigint;

  @Column({ name: 'status', type: 'text' })
  status: SettlementItemStatus;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
