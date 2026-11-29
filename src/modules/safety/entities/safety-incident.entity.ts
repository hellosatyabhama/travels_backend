// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { GeoJson } from '../../../database/types/geo-json';
import type { SafetyIncidentIncidentType, SafetyIncidentSeverity, SafetyIncidentStatus } from '../enums/safety.enum';
import { Booking } from '../../bookings/entities/booking.entity';
import { Trip } from '../../trips/entities/trip.entity';
import { User } from '../../users/entities/user.entity';

/** Safety incidents (always highest operational priority). */
@Entity('safety_incidents')
export class SafetyIncident {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'booking_id', type: 'uuid', nullable: true })
  bookingId: string | null;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_safety_incidents_booking_id' })
  booking: Relation<Booking> | null;

  @Column({ name: 'trip_id', type: 'uuid', nullable: true })
  tripId: string | null;

  @ManyToOne(() => Trip, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'trip_id', foreignKeyConstraintName: 'fk_safety_incidents_trip_id' })
  trip: Relation<Trip> | null;

  @Column({ name: 'reported_by', type: 'uuid' })
  reportedBy: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'reported_by', foreignKeyConstraintName: 'fk_safety_incidents_reported_by' })
  reportedByRef: Relation<User>;

  @Column({ name: 'incident_type', type: 'text' })
  incidentType: SafetyIncidentIncidentType;

  @Column({ name: 'severity', type: 'text' })
  severity: SafetyIncidentSeverity;

  @Column({ name: 'status', type: 'text' })
  status: SafetyIncidentStatus;

  @Column('geometry', { name: 'location', spatialFeatureType: 'Point', srid: 4326, nullable: true })
  location: GeoJson | null;

  @Column({ name: 'description', type: 'text', nullable: true })
  description: string | null;

  @Column({ name: 'acknowledged_by', type: 'uuid', nullable: true })
  acknowledgedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'acknowledged_by', foreignKeyConstraintName: 'fk_safety_incidents_acknowledged_by' })
  acknowledgedByRef: Relation<User> | null;

  @Column({ name: 'acknowledged_at', type: 'timestamptz', nullable: true })
  acknowledgedAt: Date | null;

  @Column({ name: 'resolved_by', type: 'uuid', nullable: true })
  resolvedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'resolved_by', foreignKeyConstraintName: 'fk_safety_incidents_resolved_by' })
  resolvedByRef: Relation<User> | null;

  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true })
  resolvedAt: Date | null;

  @Column({ name: 'resolution_notes', type: 'text', nullable: true })
  resolutionNotes: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
