// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, DeleteDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { GeoJson } from '../../../database/types/geo-json';
import type { RouteStatus } from '../enums/routes.enum';
import { Place } from '../../places/entities/place.entity';
import { ServiceType } from '../../catalogue/entities/service-type.entity';

/** Priced/available place-to-place route legs with distance and duration. */
@Entity('routes')
export class Route {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'origin_place_id', type: 'uuid' })
  originPlaceId: string;

  @ManyToOne(() => Place, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'origin_place_id', foreignKeyConstraintName: 'fk_routes_origin_place_id' })
  originPlace: Relation<Place>;

  @Column({ name: 'destination_place_id', type: 'uuid' })
  destinationPlaceId: string;

  @ManyToOne(() => Place, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'destination_place_id', foreignKeyConstraintName: 'fk_routes_destination_place_id' })
  destinationPlace: Relation<Place>;

  @Column({ name: 'service_type_id', type: 'uuid', nullable: true })
  serviceTypeId: string | null;

  @ManyToOne(() => ServiceType, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'service_type_id', foreignKeyConstraintName: 'fk_routes_service_type_id' })
  serviceType: Relation<ServiceType> | null;

  @Column({ name: 'distance_km', type: 'numeric', precision: 9, scale: 2 })
  distanceKm: string;

  @Column({ name: 'estimated_duration_minutes', type: 'integer' })
  estimatedDurationMinutes: number;

  @Column('geometry', { name: 'geometry', spatialFeatureType: 'LineString', srid: 4326, nullable: true })
  geometry: GeoJson | null;

  @Column({ name: 'is_available', type: 'boolean' })
  isAvailable: boolean;

  @Column({ name: 'status', type: 'text' })
  status: RouteStatus;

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
