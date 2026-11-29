// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, DeleteDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { CommissionRuleScope, CommissionRuleStatus } from '../enums/earnings.enum';
import { DriverProfile } from '../../drivers/entities/driver-profile.entity';
import { FleetPartner } from '../../fleet/entities/fleet-partner.entity';
import { ServiceType } from '../../catalogue/entities/service-type.entity';

/** Commission rule envelopes (default, per partner, per driver). No rates are seeded. */
@Entity('commission_rules')
export class CommissionRule {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'code', type: 'varchar', length: 60 })
  code: string;

  @Column({ name: 'name', type: 'varchar', length: 150 })
  name: string;

  @Column({ name: 'scope', type: 'text' })
  scope: CommissionRuleScope;

  @Column({ name: 'fleet_partner_id', type: 'uuid', nullable: true })
  fleetPartnerId: string | null;

  @ManyToOne(() => FleetPartner, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'fleet_partner_id', foreignKeyConstraintName: 'fk_commission_rules_fleet_partner_id' })
  fleetPartner: Relation<FleetPartner> | null;

  @Column({ name: 'driver_id', type: 'uuid', nullable: true })
  driverId: string | null;

  @ManyToOne(() => DriverProfile, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'driver_id', foreignKeyConstraintName: 'fk_commission_rules_driver_id' })
  driver: Relation<DriverProfile> | null;

  @Column({ name: 'service_type_id', type: 'uuid', nullable: true })
  serviceTypeId: string | null;

  @ManyToOne(() => ServiceType, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'service_type_id', foreignKeyConstraintName: 'fk_commission_rules_service_type_id' })
  serviceType: Relation<ServiceType> | null;

  @Column({ name: 'status', type: 'text' })
  status: CommissionRuleStatus;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz' })
  deletedAt: Date | null;
}
