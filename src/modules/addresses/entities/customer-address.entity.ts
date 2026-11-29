// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, DeleteDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { GeoJson } from '../../../database/types/geo-json';
import type { CustomerAddressLabel } from '../enums/addresses.enum';
import { CustomerProfile } from '../../customers/entities/customer-profile.entity';

/** Saved customer addresses with validated coordinates. */
@Entity('customer_addresses')
export class CustomerAddress {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'customer_id', type: 'uuid' })
  customerId: string;

  @ManyToOne(() => CustomerProfile, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'customer_id', foreignKeyConstraintName: 'fk_customer_addresses_customer_id' })
  customer: Relation<CustomerProfile>;

  @Column({ name: 'label', type: 'text' })
  label: CustomerAddressLabel;

  @Column({ name: 'custom_label', type: 'varchar', length: 60, nullable: true })
  customLabel: string | null;

  @Column({ name: 'line1', type: 'varchar', length: 200 })
  line1: string;

  @Column({ name: 'line2', type: 'varchar', length: 200, nullable: true })
  line2: string | null;

  @Column({ name: 'landmark', type: 'varchar', length: 200, nullable: true })
  landmark: string | null;

  @Column({ name: 'city', type: 'varchar', length: 100 })
  city: string;

  @Column({ name: 'state_name', type: 'varchar', length: 100, nullable: true })
  stateName: string | null;

  @Column({ name: 'postal_code', type: 'varchar', length: 12, nullable: true })
  postalCode: string | null;

  @Column({ name: 'country_code', type: 'char', length: 2 })
  countryCode: string;

  @Column('geometry', { name: 'location', spatialFeatureType: 'Point', srid: 4326 })
  location: GeoJson;

  @Column({ name: 'place_ref', type: 'varchar', length: 200, nullable: true })
  placeRef: string | null;

  @Column({ name: 'contact_name', type: 'varchar', length: 150, nullable: true })
  contactName: string | null;

  @Column({ name: 'contact_phone', type: 'varchar', length: 16, nullable: true })
  contactPhone: string | null;

  @Column({ name: 'is_default', type: 'boolean' })
  isDefault: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz' })
  deletedAt: Date | null;
}
