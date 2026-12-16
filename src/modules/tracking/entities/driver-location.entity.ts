// @generated-by db-gen - do not edit by hand
import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { GeoJson } from '../../../database/types/geo-json';
import type { DriverLocationSource } from '../enums/tracking.enum';
import { DriverProfile } from '../../drivers/entities/driver-profile.entity';
import { TrackingSession } from './tracking-session.entity';
import { Trip } from '../../trips/entities/trip.entity';

/** High-volume location history, range-partitioned monthly by recorded_at. Every point names its tracking session, trip, driver, assignment and vehicle; retention is a separate, not yet approved, operation. */
@Entity('driver_locations')
export class DriverLocation {
  @PrimaryColumn({ name: 'id', type: 'uuid' })
  id: string;

  @PrimaryColumn({ name: 'recorded_at', type: 'timestamptz' })
  recordedAt: Date;

  @Column({ name: 'driver_id', type: 'uuid' })
  driverId: string;

  @ManyToOne(() => DriverProfile, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'driver_id', foreignKeyConstraintName: 'fk_driver_locations_driver_id' })
  driver: Relation<DriverProfile>;

  @Column({ name: 'trip_id', type: 'uuid' })
  tripId: string;

  @ManyToOne(() => Trip, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'trip_id', foreignKeyConstraintName: 'fk_driver_locations_trip_id' })
  trip: Relation<Trip>;

  @Column({ name: 'tracking_session_id', type: 'uuid' })
  trackingSessionId: string;

  @ManyToOne(() => TrackingSession, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'tracking_session_id', foreignKeyConstraintName: 'fk_driver_locations_tracking_session_id' })
  trackingSession: Relation<TrackingSession>;

  @Column({ name: 'assignment_id', type: 'uuid' })
  assignmentId: string;

  @Column({ name: 'vehicle_id', type: 'uuid' })
  vehicleId: string;

  @Column({ name: 'client_event_id', type: 'varchar', length: 64 })
  clientEventId: string;

  @Column({ name: 'client_sequence', type: 'bigint', transformer: bigintTransformer })
  clientSequence: bigint;

  @Column('geometry', { name: 'location', spatialFeatureType: 'Point', srid: 4326 })
  location: GeoJson;

  @Column({ name: 'accuracy_m', type: 'numeric', precision: 8, scale: 2, nullable: true })
  accuracyM: string | null;

  @Column({ name: 'speed_mps', type: 'numeric', precision: 7, scale: 2, nullable: true })
  speedMps: string | null;

  @Column({ name: 'heading_deg', type: 'numeric', precision: 5, scale: 2, nullable: true })
  headingDeg: string | null;

  @Column({ name: 'altitude_m', type: 'numeric', precision: 8, scale: 2, nullable: true })
  altitudeM: string | null;

  @Column({ name: 'source', type: 'text' })
  source: DriverLocationSource;

  @Column({ name: 'quality_flags', type: 'text', array: true })
  qualityFlags: string[];

  @Column({ name: 'received_at', type: 'timestamptz' })
  receivedAt: Date;
}
