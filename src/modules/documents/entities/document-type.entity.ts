// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { DocumentTypeOwnerType, DocumentTypeStatus } from '../enums/documents.enum';

/** Document type catalogue (registration, insurance, licence ...). Seeded reference data. */
@Entity('document_types')
export class DocumentType {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'code', type: 'varchar', length: 60 })
  code: string;

  @Column({ name: 'owner_type', type: 'text' })
  ownerType: DocumentTypeOwnerType;

  @Column({ name: 'name', type: 'varchar', length: 150 })
  name: string;

  @Column({ name: 'requires_expiry', type: 'boolean' })
  requiresExpiry: boolean;

  @Column({ name: 'is_required', type: 'boolean' })
  isRequired: boolean;

  @Column({ name: 'blocks_assignment_when_expired', type: 'boolean' })
  blocksAssignmentWhenExpired: boolean;

  @Column({ name: 'reminder_days_before_expiry', type: 'integer', nullable: true })
  reminderDaysBeforeExpiry: number | null;

  @Column({ name: 'status', type: 'text' })
  status: DocumentTypeStatus;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
