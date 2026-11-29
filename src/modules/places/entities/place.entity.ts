// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, DeleteDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { GeoJson } from '../../../database/types/geo-json';
import type { PlacePlaceType } from '../enums/places.enum';
import { City } from '../../service-areas/entities/city.entity';

/** Airports, railway stations, hotels, landmarks and other pick-up / drop-off locations. */
@Entity('places')
export class Place {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'city_id', type: 'uuid', nullable: true })
  cityId: string | null;

  @ManyToOne(() => City, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'city_id', foreignKeyConstraintName: 'fk_places_city_id' })
  city: Relation<City> | null;

  @Column({ name: 'place_type', type: 'text' })
  placeType: PlacePlaceType;

  @Column({ name: 'name', type: 'varchar', length: 200 })
  name: string;

  @Column({ name: 'code', type: 'varchar', length: 10, nullable: true })
  code: string | null;

  @Column({ name: 'address', type: 'text', nullable: true })
  address: string | null;

  @Column('geometry', { name: 'location', spatialFeatureType: 'Point', srid: 4326 })
  location: GeoJson;

  @Column({ name: 'provider_place_id', type: 'varchar', length: 200, nullable: true })
  providerPlaceId: string | null;

  @Column({ name: 'is_active', type: 'boolean' })
  isActive: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz' })
  deletedAt: Date | null;
}
