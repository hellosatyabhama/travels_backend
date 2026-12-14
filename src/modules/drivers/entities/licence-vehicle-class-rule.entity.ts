// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { LicenceVehicleClassRuleStatus, LicenceVehicleClassRuleVehicleClass } from '../enums/drivers.enum';
import { User } from '../../users/entities/user.entity';

/** Approved driving-licence class to vehicle class compatibility rules (Phase 11.18, D-30). No official mapping is seeded; no rule means incompatible. */
@Entity('licence_vehicle_class_rules')
export class LicenceVehicleClassRule {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'licence_class', type: 'varchar', length: 30 })
  licenceClass: string;

  @Column({ name: 'vehicle_class', type: 'text' })
  vehicleClass: LicenceVehicleClassRuleVehicleClass;

  @Column({ name: 'effective_from', type: 'date' })
  effectiveFrom: string;

  @Column({ name: 'effective_until', type: 'date', nullable: true })
  effectiveUntil: string | null;

  @Column({ name: 'status', type: 'text' })
  status: LicenceVehicleClassRuleStatus;

  @Column({ name: 'source_reference', type: 'varchar', length: 300, nullable: true })
  sourceReference: string | null;

  @Column({ name: 'approved_by', type: 'uuid', nullable: true })
  approvedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'approved_by', foreignKeyConstraintName: 'fk_licence_vehicle_class_rules_approved_by' })
  approvedByRef: Relation<User> | null;

  @Column({ name: 'approved_at', type: 'timestamptz', nullable: true })
  approvedAt: Date | null;

  @Column({ name: 'validity', type: 'daterange', insert: false, update: false })
  validity: string;

  @Column({ name: 'scope_key', type: 'text', insert: false, update: false })
  scopeKey: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
