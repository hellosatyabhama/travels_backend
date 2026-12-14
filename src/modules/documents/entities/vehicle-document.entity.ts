// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { VehicleDocumentStatus } from '../enums/documents.enum';
import { DocumentType } from './document-type.entity';
import { StoredFile } from '../../uploads/entities/stored-file.entity';
import { User } from '../../users/entities/user.entity';
import { Vehicle } from '../../vehicles/entities/vehicle.entity';

/** Vehicle compliance documents (registration, insurance, fitness, permit). */
@Entity('vehicle_documents')
export class VehicleDocument {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'vehicle_id', type: 'uuid' })
  vehicleId: string;

  @ManyToOne(() => Vehicle, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'vehicle_id', foreignKeyConstraintName: 'fk_vehicle_documents_vehicle_id' })
  vehicle: Relation<Vehicle>;

  @Column({ name: 'document_type_id', type: 'uuid' })
  documentTypeId: string;

  @ManyToOne(() => DocumentType, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'document_type_id', foreignKeyConstraintName: 'fk_vehicle_documents_document_type_id' })
  documentType: Relation<DocumentType>;

  @Column({ name: 'document_number', type: 'varchar', length: 100, nullable: true, select: false })
  documentNumber: string | null;

  @Column({ name: 'document_number_encrypted', type: 'text', nullable: true, select: false })
  documentNumberEncrypted: string | null;

  @Column({ name: 'document_number_last4', type: 'varchar', length: 4, nullable: true })
  documentNumberLast4: string | null;

  @Column({ name: 'file_id', type: 'uuid' })
  fileId: string;

  @ManyToOne(() => StoredFile, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'file_id', foreignKeyConstraintName: 'fk_vehicle_documents_file_id' })
  file: Relation<StoredFile>;

  @Column({ name: 'issued_on', type: 'date', nullable: true })
  issuedOn: string | null;

  @Column({ name: 'expires_on', type: 'date', nullable: true })
  expiresOn: string | null;

  @Column({ name: 'status', type: 'text' })
  status: VehicleDocumentStatus;

  @Column({ name: 'reviewed_by', type: 'uuid', nullable: true })
  reviewedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'reviewed_by', foreignKeyConstraintName: 'fk_vehicle_documents_reviewed_by' })
  reviewedByRef: Relation<User> | null;

  @Column({ name: 'reviewed_at', type: 'timestamptz', nullable: true })
  reviewedAt: Date | null;

  @Column({ name: 'rejection_reason', type: 'text', nullable: true })
  rejectionReason: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
