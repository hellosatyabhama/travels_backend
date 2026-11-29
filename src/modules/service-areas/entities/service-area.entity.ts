// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, DeleteDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { GeoJson } from '../../../database/types/geo-json';
import type { ServiceAreaStatus } from '../enums/service-areas.enum';
import { City } from './city.entity';

/** Operating zones with PostGIS boundaries and operational lead/buffer settings. */
@Entity('service_areas')
export class ServiceArea {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'city_id', type: 'uuid' })
  cityId: string;

  @ManyToOne(() => City, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'city_id', foreignKeyConstraintName: 'fk_service_areas_city_id' })
  city: Relation<City>;

  @Column({ name: 'code', type: 'varchar', length: 40 })
  code: string;

  @Column({ name: 'name', type: 'varchar', length: 150 })
  name: string;

  @Column('geometry', { name: 'boundary', spatialFeatureType: 'MultiPolygon', srid: 4326 })
  boundary: GeoJson;

  @Column({ name: 'timezone', type: 'varchar', length: 64 })
  timezone: string;

  @Column({ name: 'min_lead_time_minutes', type: 'integer' })
  minLeadTimeMinutes: number;

  @Column({ name: 'pre_buffer_minutes', type: 'integer' })
  preBufferMinutes: number;

  @Column({ name: 'post_buffer_minutes', type: 'integer' })
  postBufferMinutes: number;

  @Column({ name: 'book_now_enabled', type: 'boolean' })
  bookNowEnabled: boolean;

  @Column({ name: 'status', type: 'text' })
  status: ServiceAreaStatus;

  @Column({ name: 'effective_from', type: 'timestamptz' })
  effectiveFrom: Date;

  @Column({ name: 'effective_until', type: 'timestamptz', nullable: true })
  effectiveUntil: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz' })
  deletedAt: Date | null;
}
