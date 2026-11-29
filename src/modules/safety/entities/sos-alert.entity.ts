// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { GeoJson } from '../../../database/types/geo-json';
import type { SosAlertStatus } from '../enums/safety.enum';
import { Booking } from '../../bookings/entities/booking.entity';
import { SafetyIncident } from './safety-incident.entity';
import { Trip } from '../../trips/entities/trip.entity';
import { User } from '../../users/entities/user.entity';

/** SOS triggers with location snapshot. Response workflow is operational, not guaranteed emergency response. */
@Entity('sos_alerts')
export class SosAlert {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'fk_sos_alerts_user_id' })
  user: Relation<User>;

  @Column({ name: 'trip_id', type: 'uuid', nullable: true })
  tripId: string | null;

  @ManyToOne(() => Trip, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'trip_id', foreignKeyConstraintName: 'fk_sos_alerts_trip_id' })
  trip: Relation<Trip> | null;

  @Column({ name: 'booking_id', type: 'uuid', nullable: true })
  bookingId: string | null;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_sos_alerts_booking_id' })
  booking: Relation<Booking> | null;

  @Column('geometry', { name: 'location', spatialFeatureType: 'Point', srid: 4326, nullable: true })
  location: GeoJson | null;

  @Column({ name: 'status', type: 'text' })
  status: SosAlertStatus;

  @Column({ name: 'triggered_at', type: 'timestamptz' })
  triggeredAt: Date;

  @Column({ name: 'acknowledged_by', type: 'uuid', nullable: true })
  acknowledgedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'acknowledged_by', foreignKeyConstraintName: 'fk_sos_alerts_acknowledged_by' })
  acknowledgedByRef: Relation<User> | null;

  @Column({ name: 'acknowledged_at', type: 'timestamptz', nullable: true })
  acknowledgedAt: Date | null;

  @Column({ name: 'safety_incident_id', type: 'uuid', nullable: true })
  safetyIncidentId: string | null;

  @ManyToOne(() => SafetyIncident, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'safety_incident_id', foreignKeyConstraintName: 'fk_sos_alerts_safety_incident_id' })
  safetyIncident: Relation<SafetyIncident> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
