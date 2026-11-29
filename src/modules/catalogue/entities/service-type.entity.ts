// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { ServiceTypeBillingBasis, ServiceTypeStatus, ServiceTypeTripType } from '../enums/catalogue.enum';

/** Travel service types (local, airport transfer, outstation, ...). Seeded reference data. */
@Entity('service_types')
export class ServiceType {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'code', type: 'varchar', length: 40 })
  code: string;

  @Column({ name: 'name', type: 'varchar', length: 100 })
  name: string;

  @Column({ name: 'trip_type', type: 'text' })
  tripType: ServiceTypeTripType;

  @Column({ name: 'billing_basis', type: 'text' })
  billingBasis: ServiceTypeBillingBasis;

  @Column({ name: 'requires_return', type: 'boolean' })
  requiresReturn: boolean;

  @Column({ name: 'description', type: 'text', nullable: true })
  description: string | null;

  @Column({ name: 'display_order', type: 'smallint' })
  displayOrder: number;

  @Column({ name: 'status', type: 'text' })
  status: ServiceTypeStatus;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
