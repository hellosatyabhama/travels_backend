// @generated-by db-gen - do not edit by hand
import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { DocumentVerificationAction } from '../enums/documents.enum';
import { DriverDocument } from './driver-document.entity';
import { FleetPartnerDocument } from './fleet-partner-document.entity';
import { User } from '../../users/entities/user.entity';
import { VehicleDocument } from './vehicle-document.entity';

/** Append-only review trail for vehicle, driver and partner documents (explicit FKs, no polymorphism). */
@Entity('document_verifications')
export class DocumentVerification {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'vehicle_document_id', type: 'uuid', nullable: true })
  vehicleDocumentId: string | null;

  @ManyToOne(() => VehicleDocument, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'vehicle_document_id', foreignKeyConstraintName: 'fk_document_verifications_vehicle_document_id' })
  vehicleDocument: Relation<VehicleDocument> | null;

  @Column({ name: 'driver_document_id', type: 'uuid', nullable: true })
  driverDocumentId: string | null;

  @ManyToOne(() => DriverDocument, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'driver_document_id', foreignKeyConstraintName: 'fk_document_verifications_driver_document_id' })
  driverDocument: Relation<DriverDocument> | null;

  @Column({ name: 'partner_document_id', type: 'uuid', nullable: true })
  partnerDocumentId: string | null;

  @ManyToOne(() => FleetPartnerDocument, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'partner_document_id', foreignKeyConstraintName: 'fk_document_verifications_partner_document_id' })
  partnerDocument: Relation<FleetPartnerDocument> | null;

  @Column({ name: 'action', type: 'text' })
  action: DocumentVerificationAction;

  @Column({ name: 'performed_by', type: 'uuid', nullable: true })
  performedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'performed_by', foreignKeyConstraintName: 'fk_document_verifications_performed_by' })
  performedByRef: Relation<User> | null;

  @Column({ name: 'reason', type: 'text', nullable: true })
  reason: string | null;

  @Column({ name: 'occurred_at', type: 'timestamptz' })
  occurredAt: Date;
}
