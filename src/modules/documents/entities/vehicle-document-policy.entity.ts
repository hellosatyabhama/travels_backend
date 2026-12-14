// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { VehicleDocumentPolicyRequirement, VehicleDocumentPolicyStatus, VehicleDocumentPolicyVehicleClass } from '../enums/documents.enum';
import { City } from '../../service-areas/entities/city.entity';
import { DocumentType } from './document-type.entity';
import { State } from '../../service-areas/entities/state.entity';
import { User } from '../../users/entities/user.entity';
import { VehicleCategory } from '../../vehicle-categories/entities/vehicle-category.entity';

/** Vehicle document requirement policies (Phase 11.10, D-31). Override document_types.is_required per scope; most specific active policy wins. No statutory content is seeded. */
@Entity('vehicle_document_policies')
export class VehicleDocumentPolicy {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'document_type_id', type: 'uuid' })
  documentTypeId: string;

  @ManyToOne(() => DocumentType, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'document_type_id', foreignKeyConstraintName: 'fk_vehicle_document_policies_document_type_id' })
  documentType: Relation<DocumentType>;

  @Column({ name: 'vehicle_class', type: 'text', nullable: true })
  vehicleClass: VehicleDocumentPolicyVehicleClass | null;

  @Column({ name: 'vehicle_category_id', type: 'uuid', nullable: true })
  vehicleCategoryId: string | null;

  @ManyToOne(() => VehicleCategory, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'vehicle_category_id', foreignKeyConstraintName: 'fk_vehicle_document_policies_vehicle_category_id' })
  vehicleCategory: Relation<VehicleCategory> | null;

  @Column({ name: 'state_id', type: 'uuid', nullable: true })
  stateId: string | null;

  @ManyToOne(() => State, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'state_id', foreignKeyConstraintName: 'fk_vehicle_document_policies_state_id' })
  state: Relation<State> | null;

  @Column({ name: 'city_id', type: 'uuid', nullable: true })
  cityId: string | null;

  @ManyToOne(() => City, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'city_id', foreignKeyConstraintName: 'fk_vehicle_document_policies_city_id' })
  city: Relation<City> | null;

  @Column({ name: 'requirement', type: 'text' })
  requirement: VehicleDocumentPolicyRequirement;

  @Column({ name: 'effective_from', type: 'date' })
  effectiveFrom: string;

  @Column({ name: 'effective_until', type: 'date', nullable: true })
  effectiveUntil: string | null;

  @Column({ name: 'status', type: 'text' })
  status: VehicleDocumentPolicyStatus;

  @Column({ name: 'source_reference', type: 'varchar', length: 300, nullable: true })
  sourceReference: string | null;

  @Column({ name: 'approved_by', type: 'uuid', nullable: true })
  approvedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'approved_by', foreignKeyConstraintName: 'fk_vehicle_document_policies_approved_by' })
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
