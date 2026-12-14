// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, DeleteDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { FleetPartnerApprovalStatus, FleetPartnerOperationalStatus, FleetPartnerPartnerType } from '../enums/fleet.enum';
import { User } from '../../users/entities/user.entity';

/** Fleet operators (individual or business). Self-service portal is a future phase. */
@Entity('fleet_partners')
export class FleetPartner {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'partner_type', type: 'text' })
  partnerType: FleetPartnerPartnerType;

  @Column({ name: 'legal_name', type: 'varchar', length: 200 })
  legalName: string;

  @Column({ name: 'trade_name', type: 'varchar', length: 200, nullable: true })
  tradeName: string | null;

  @Column({ name: 'gstin', type: 'varchar', length: 15, nullable: true })
  gstin: string | null;

  @Column({ name: 'pan', type: 'varchar', length: 10, nullable: true, select: false })
  pan: string | null;

  @Column({ name: 'pan_encrypted', type: 'text', nullable: true, select: false })
  panEncrypted: string | null;

  @Column({ name: 'pan_last4', type: 'varchar', length: 4, nullable: true })
  panLast4: string | null;

  @Column({ name: 'contact_name', type: 'varchar', length: 150 })
  contactName: string;

  @Column({ name: 'contact_email', type: 'citext', nullable: true })
  contactEmail: string | null;

  @Column({ name: 'contact_phone', type: 'varchar', length: 16 })
  contactPhone: string;

  @Column({ name: 'operational_status', type: 'text' })
  operationalStatus: FleetPartnerOperationalStatus;

  @Column({ name: 'approval_status', type: 'text' })
  approvalStatus: FleetPartnerApprovalStatus;

  @Column({ name: 'self_service_enabled', type: 'boolean' })
  selfServiceEnabled: boolean;

  @Column({ name: 'approved_by', type: 'uuid', nullable: true })
  approvedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'approved_by', foreignKeyConstraintName: 'fk_fleet_partners_approved_by' })
  approvedByRef: Relation<User> | null;

  @Column({ name: 'approved_at', type: 'timestamptz', nullable: true })
  approvedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz' })
  deletedAt: Date | null;
}
