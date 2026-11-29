// @generated-by db-gen - do not edit by hand
import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { GeoJson } from '../../../database/types/geo-json';
import { DriverProfile } from '../../drivers/entities/driver-profile.entity';
import { TrackingSession } from './tracking-session.entity';
import { Trip } from '../../trips/entities/trip.entity';

/** High-volume location history, range-partitioned monthly by recorded_at (retention by dropping partitions). */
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

  @Column({ name: 'trip_id', type: 'uuid', nullable: true })
  tripId: string | null;

  @ManyToOne(() => Trip, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'trip_id', foreignKeyConstraintName: 'fk_driver_locations_trip_id' })
  trip: Relation<Trip> | null;

  @Column({ name: 'tracking_session_id', type: 'uuid', nullable: true })
  trackingSessionId: string | null;

  @ManyToOne(() => TrackingSession, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'tracking_session_id', foreignKeyConstraintName: 'fk_driver_locations_tracking_session_id' })
  trackingSession: Relation<TrackingSession> | null;

  @Column('geometry', { name: 'location', spatialFeatureType: 'Point', srid: 4326 })
  location: GeoJson;

  @Column({ name: 'accuracy_m', type: 'numeric', precision: 8, scale: 2, nullable: true })
  accuracyM: string | null;

  @Column({ name: 'speed_mps', type: 'numeric', precision: 7, scale: 2, nullable: true })
  speedMps: string | null;

  @Column({ name: 'heading_deg', type: 'numeric', precision: 5, scale: 2, nullable: true })
  headingDeg: string | null;

  @Column({ name: 'received_at', type: 'timestamptz' })
  receivedAt: Date;
}
