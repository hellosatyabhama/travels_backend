// @generated-by db-gen - do not edit by hand
import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { GeoJson } from '../../../database/types/geo-json';
import { DriverProfile } from '../../drivers/entities/driver-profile.entity';
import { TrackingSession } from './tracking-session.entity';
import { Trip } from '../../trips/entities/trip.entity';

/** Latest accepted location per driver while a tracking session is active (upserted in event order, deleted when the session ends). Supports nearest-driver spatial queries. */
@Entity('driver_location_latest')
export class DriverLocationLatest {
  @PrimaryColumn({ name: 'driver_id', type: 'uuid' })
  driverId: string;

  @ManyToOne(() => DriverProfile, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'driver_id', foreignKeyConstraintName: 'fk_driver_location_latest_driver_id' })
  driver: Relation<DriverProfile>;

  @Column({ name: 'trip_id', type: 'uuid' })
  tripId: string;

  @ManyToOne(() => Trip, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'trip_id', foreignKeyConstraintName: 'fk_driver_location_latest_trip_id' })
  trip: Relation<Trip>;

  @Column({ name: 'tracking_session_id', type: 'uuid' })
  trackingSessionId: string;

  @ManyToOne(() => TrackingSession, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'tracking_session_id', foreignKeyConstraintName: 'fk_driver_location_latest_tracking_session_id' })
  trackingSession: Relation<TrackingSession>;

  @Column({ name: 'assignment_id', type: 'uuid' })
  assignmentId: string;

  @Column({ name: 'vehicle_id', type: 'uuid' })
  vehicleId: string;

  @Column({ name: 'event_id', type: 'uuid' })
  eventId: string;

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

  @Column({ name: 'recorded_at', type: 'timestamptz' })
  recordedAt: Date;

  @Column({ name: 'received_at', type: 'timestamptz' })
  receivedAt: Date;
}
