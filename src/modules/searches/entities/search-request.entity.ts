// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { GeoJson } from '../../../database/types/geo-json';
import { Place } from '../../places/entities/place.entity';
import { SearchSession } from './search-session.entity';
import { ServiceArea } from '../../service-areas/entities/service-area.entity';
import { ServiceType } from '../../catalogue/entities/service-type.entity';
import { VehicleCategory } from '../../vehicle-categories/entities/vehicle-category.entity';

/** Search parameters submitted by a customer (retention-limited). */
@Entity('search_requests')
export class SearchRequest {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'search_session_id', type: 'uuid' })
  searchSessionId: string;

  @ManyToOne(() => SearchSession, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'search_session_id', foreignKeyConstraintName: 'fk_search_requests_search_session_id' })
  searchSession: Relation<SearchSession>;

  @Column({ name: 'service_type_id', type: 'uuid' })
  serviceTypeId: string;

  @ManyToOne(() => ServiceType, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'service_type_id', foreignKeyConstraintName: 'fk_search_requests_service_type_id' })
  serviceType: Relation<ServiceType>;

  @Column({ name: 'service_area_id', type: 'uuid', nullable: true })
  serviceAreaId: string | null;

  @ManyToOne(() => ServiceArea, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'service_area_id', foreignKeyConstraintName: 'fk_search_requests_service_area_id' })
  serviceArea: Relation<ServiceArea> | null;

  @Column({ name: 'pickup_place_id', type: 'uuid', nullable: true })
  pickupPlaceId: string | null;

  @ManyToOne(() => Place, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'pickup_place_id', foreignKeyConstraintName: 'fk_search_requests_pickup_place_id' })
  pickupPlace: Relation<Place> | null;

  @Column({ name: 'pickup_address', type: 'text' })
  pickupAddress: string;

  @Column('geometry', { name: 'pickup_location', spatialFeatureType: 'Point', srid: 4326 })
  pickupLocation: GeoJson;

  @Column({ name: 'drop_place_id', type: 'uuid', nullable: true })
  dropPlaceId: string | null;

  @ManyToOne(() => Place, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'drop_place_id', foreignKeyConstraintName: 'fk_search_requests_drop_place_id' })
  dropPlace: Relation<Place> | null;

  @Column({ name: 'drop_address', type: 'text', nullable: true })
  dropAddress: string | null;

  @Column('geometry', { name: 'drop_location', spatialFeatureType: 'Point', srid: 4326, nullable: true })
  dropLocation: GeoJson | null;

  @Column({ name: 'pickup_at', type: 'timestamptz' })
  pickupAt: Date;

  @Column({ name: 'return_at', type: 'timestamptz', nullable: true })
  returnAt: Date | null;

  @Column({ name: 'passenger_count', type: 'smallint' })
  passengerCount: number;

  @Column({ name: 'large_luggage_count', type: 'smallint' })
  largeLuggageCount: number;

  @Column({ name: 'small_luggage_count', type: 'smallint' })
  smallLuggageCount: number;

  @Column({ name: 'vehicle_category_id', type: 'uuid', nullable: true })
  vehicleCategoryId: string | null;

  @ManyToOne(() => VehicleCategory, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'vehicle_category_id', foreignKeyConstraintName: 'fk_search_requests_vehicle_category_id' })
  vehicleCategory: Relation<VehicleCategory> | null;

  @Column({ name: 'estimated_distance_km', type: 'numeric', precision: 9, scale: 2, nullable: true })
  estimatedDistanceKm: string | null;

  @Column({ name: 'estimated_duration_minutes', type: 'integer', nullable: true })
  estimatedDurationMinutes: number | null;

  @Column({ name: 'result_summary', type: 'jsonb' })
  resultSummary: Record<string, unknown>;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
