// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { TrackingSessionEndedReason, TrackingSessionStatus } from '../enums/tracking.enum';
import { BookingAssignment } from '../../assignments/entities/booking-assignment.entity';
import { ConsentRecord } from '../../consent/entities/consent-record.entity';
import { DriverProfile } from '../../drivers/entities/driver-profile.entity';
import { LegalDocument } from '../../consent/entities/legal-document.entity';
import { Trip } from '../../trips/entities/trip.entity';
import { User } from '../../users/entities/user.entity';
import { Vehicle } from '../../vehicles/entities/vehicle.entity';

/** Defined period during which a driver shares location for one trip, bound to the driver, trip, accepted assignment, vehicle and the consent evidence (Phase 16). */
@Entity('tracking_sessions')
export class TrackingSession {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'trip_id', type: 'uuid' })
  tripId: string;

  @ManyToOne(() => Trip, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'trip_id', foreignKeyConstraintName: 'fk_tracking_sessions_trip_id' })
  trip: Relation<Trip>;

  @Column({ name: 'driver_id', type: 'uuid' })
  driverId: string;

  @ManyToOne(() => DriverProfile, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'driver_id', foreignKeyConstraintName: 'fk_tracking_sessions_driver_id' })
  driver: Relation<DriverProfile>;

  @Column({ name: 'assignment_id', type: 'uuid' })
  assignmentId: string;

  @ManyToOne(() => BookingAssignment, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'assignment_id', foreignKeyConstraintName: 'fk_tracking_sessions_assignment_id' })
  assignment: Relation<BookingAssignment>;

  @Column({ name: 'vehicle_id', type: 'uuid' })
  vehicleId: string;

  @ManyToOne(() => Vehicle, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'vehicle_id', foreignKeyConstraintName: 'fk_tracking_sessions_vehicle_id' })
  vehicle: Relation<Vehicle>;

  @Column({ name: 'legal_document_id', type: 'uuid' })
  legalDocumentId: string;

  @ManyToOne(() => LegalDocument, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'legal_document_id', foreignKeyConstraintName: 'fk_tracking_sessions_legal_document_id' })
  legalDocument: Relation<LegalDocument>;

  @Column({ name: 'consent_record_id', type: 'uuid' })
  consentRecordId: string;

  @ManyToOne(() => ConsentRecord, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'consent_record_id', foreignKeyConstraintName: 'fk_tracking_sessions_consent_record_id' })
  consentRecord: Relation<ConsentRecord>;

  @Column({ name: 'resumed_from_session_id', type: 'uuid', nullable: true })
  resumedFromSessionId: string | null;

  @ManyToOne(() => TrackingSession, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'resumed_from_session_id', foreignKeyConstraintName: 'fk_tracking_sessions_resumed_from_session_id' })
  resumedFromSession: Relation<TrackingSession> | null;

  @Column({ name: 'status', type: 'text' })
  status: TrackingSessionStatus;

  @Column({ name: 'device_id', type: 'varchar', length: 200, nullable: true })
  deviceId: string | null;

  @Column({ name: 'consent_given_at', type: 'timestamptz' })
  consentGivenAt: Date;

  @Column({ name: 'started_at', type: 'timestamptz' })
  startedAt: Date;

  @Column({ name: 'ended_at', type: 'timestamptz', nullable: true })
  endedAt: Date | null;

  @Column({ name: 'ended_reason', type: 'text', nullable: true })
  endedReason: TrackingSessionEndedReason | null;

  @Column({ name: 'ended_note', type: 'varchar', length: 500, nullable: true })
  endedNote: string | null;

  @Column({ name: 'ended_by', type: 'uuid', nullable: true })
  endedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'ended_by', foreignKeyConstraintName: 'fk_tracking_sessions_ended_by' })
  endedByRef: Relation<User> | null;

  @Column({ name: 'resume_approved_at', type: 'timestamptz', nullable: true })
  resumeApprovedAt: Date | null;

  @Column({ name: 'resume_approved_by', type: 'uuid', nullable: true })
  resumeApprovedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'resume_approved_by', foreignKeyConstraintName: 'fk_tracking_sessions_resume_approved_by' })
  resumeApprovedByRef: Relation<User> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
