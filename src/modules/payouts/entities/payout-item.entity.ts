// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { PayoutItemStatus } from '../enums/payouts.enum';
import { DriverEarning } from '../../earnings/entities/driver-earning.entity';
import { FleetPartnerEarning } from '../../earnings/entities/fleet-partner-earning.entity';
import { Payout } from './payout.entity';

/** Earnings included in a payout. An earning can be in at most one included payout. */
@Entity('payout_items')
export class PayoutItem {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'payout_id', type: 'uuid' })
  payoutId: string;

  @ManyToOne(() => Payout, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'payout_id', foreignKeyConstraintName: 'fk_payout_items_payout_id' })
  payout: Relation<Payout>;

  @Column({ name: 'driver_earning_id', type: 'uuid', nullable: true })
  driverEarningId: string | null;

  @ManyToOne(() => DriverEarning, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'driver_earning_id', foreignKeyConstraintName: 'fk_payout_items_driver_earning_id' })
  driverEarning: Relation<DriverEarning> | null;

  @Column({ name: 'fleet_partner_earning_id', type: 'uuid', nullable: true })
  fleetPartnerEarningId: string | null;

  @ManyToOne(() => FleetPartnerEarning, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'fleet_partner_earning_id', foreignKeyConstraintName: 'fk_payout_items_fleet_partner_earning_id' })
  fleetPartnerEarning: Relation<FleetPartnerEarning> | null;

  @Column({ name: 'amount_minor', type: 'bigint', transformer: bigintTransformer })
  amountMinor: bigint;

  @Column({ name: 'status', type: 'text' })
  status: PayoutItemStatus;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
