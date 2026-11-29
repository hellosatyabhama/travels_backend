// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, DeleteDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { GeoJson } from '../../../database/types/geo-json';
import type { FleetPartnerAddressAddressType } from '../enums/fleet.enum';
import { FleetPartner } from './fleet-partner.entity';

/** Registered / operating / billing addresses of a partner. */
@Entity('fleet_partner_addresses')
export class FleetPartnerAddress {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'partner_id', type: 'uuid' })
  partnerId: string;

  @ManyToOne(() => FleetPartner, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'partner_id', foreignKeyConstraintName: 'fk_fleet_partner_addresses_partner_id' })
  partner: Relation<FleetPartner>;

  @Column({ name: 'address_type', type: 'text' })
  addressType: FleetPartnerAddressAddressType;

  @Column({ name: 'line1', type: 'varchar', length: 200 })
  line1: string;

  @Column({ name: 'line2', type: 'varchar', length: 200, nullable: true })
  line2: string | null;

  @Column({ name: 'city', type: 'varchar', length: 100 })
  city: string;

  @Column({ name: 'state_name', type: 'varchar', length: 100, nullable: true })
  stateName: string | null;

  @Column({ name: 'postal_code', type: 'varchar', length: 12, nullable: true })
  postalCode: string | null;

  @Column({ name: 'country_code', type: 'char', length: 2 })
  countryCode: string;

  @Column('geometry', { name: 'location', spatialFeatureType: 'Point', srid: 4326, nullable: true })
  location: GeoJson | null;

  @Column({ name: 'is_primary', type: 'boolean' })
  isPrimary: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz' })
  deletedAt: Date | null;
}
