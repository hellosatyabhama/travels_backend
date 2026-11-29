// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, DeleteDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { ReviewReviewTarget, ReviewStatus } from '../enums/reviews.enum';
import { Booking } from '../../bookings/entities/booking.entity';
import { DriverProfile } from '../../drivers/entities/driver-profile.entity';
import { Trip } from '../../trips/entities/trip.entity';
import { User } from '../../users/entities/user.entity';

/** Ratings/reviews tied to a completed booking. One review per booking, reviewer and target. */
@Entity('reviews')
export class Review {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'booking_id', type: 'uuid' })
  bookingId: string;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_reviews_booking_id' })
  booking: Relation<Booking>;

  @Column({ name: 'trip_id', type: 'uuid', nullable: true })
  tripId: string | null;

  @ManyToOne(() => Trip, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'trip_id', foreignKeyConstraintName: 'fk_reviews_trip_id' })
  trip: Relation<Trip> | null;

  @Column({ name: 'reviewer_user_id', type: 'uuid' })
  reviewerUserId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'reviewer_user_id', foreignKeyConstraintName: 'fk_reviews_reviewer_user_id' })
  reviewerUser: Relation<User>;

  @Column({ name: 'review_target', type: 'text' })
  reviewTarget: ReviewReviewTarget;

  @Column({ name: 'driver_id', type: 'uuid', nullable: true })
  driverId: string | null;

  @ManyToOne(() => DriverProfile, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'driver_id', foreignKeyConstraintName: 'fk_reviews_driver_id' })
  driver: Relation<DriverProfile> | null;

  @Column({ name: 'rating', type: 'smallint' })
  rating: number;

  @Column({ name: 'tags', type: 'text', array: true })
  tags: string[];

  @Column({ name: 'comment', type: 'text', nullable: true })
  comment: string | null;

  @Column({ name: 'status', type: 'text' })
  status: ReviewStatus;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz' })
  deletedAt: Date | null;
}
