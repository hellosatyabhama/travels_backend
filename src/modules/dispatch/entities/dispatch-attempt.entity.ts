// @generated-by db-gen - do not edit by hand
import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { DispatchAttemptOutcome } from '../enums/dispatch.enum';
import { DispatchRequest } from './dispatch-request.entity';
import { DriverProfile } from '../../drivers/entities/driver-profile.entity';
import { User } from '../../users/entities/user.entity';
import { Vehicle } from '../../vehicles/entities/vehicle.entity';

/** Append-only log of offers/attempts made while dispatching. */
@Entity('dispatch_attempts')
export class DispatchAttempt {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'dispatch_request_id', type: 'uuid' })
  dispatchRequestId: string;

  @ManyToOne(() => DispatchRequest, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'dispatch_request_id', foreignKeyConstraintName: 'fk_dispatch_attempts_dispatch_request_id' })
  dispatchRequest: Relation<DispatchRequest>;

  @Column({ name: 'attempted_by', type: 'uuid', nullable: true })
  attemptedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'attempted_by', foreignKeyConstraintName: 'fk_dispatch_attempts_attempted_by' })
  attemptedByRef: Relation<User> | null;

  @Column({ name: 'candidate_driver_id', type: 'uuid', nullable: true })
  candidateDriverId: string | null;

  @ManyToOne(() => DriverProfile, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'candidate_driver_id', foreignKeyConstraintName: 'fk_dispatch_attempts_candidate_driver_id' })
  candidateDriver: Relation<DriverProfile> | null;

  @Column({ name: 'candidate_vehicle_id', type: 'uuid', nullable: true })
  candidateVehicleId: string | null;

  @ManyToOne(() => Vehicle, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'candidate_vehicle_id', foreignKeyConstraintName: 'fk_dispatch_attempts_candidate_vehicle_id' })
  candidateVehicle: Relation<Vehicle> | null;

  @Column({ name: 'outcome', type: 'text' })
  outcome: DispatchAttemptOutcome;

  @Column({ name: 'reason', type: 'text', nullable: true })
  reason: string | null;

  @Column({ name: 'occurred_at', type: 'timestamptz' })
  occurredAt: Date;
}
