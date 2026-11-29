// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { Review } from './review.entity';
import { User } from '../../users/entities/user.entity';

/** Staff/driver responses to reviews. */
@Entity('review_responses')
export class ReviewResponse {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'review_id', type: 'uuid' })
  reviewId: string;

  @ManyToOne(() => Review, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'review_id', foreignKeyConstraintName: 'fk_review_responses_review_id' })
  review: Relation<Review>;

  @Column({ name: 'responder_user_id', type: 'uuid' })
  responderUserId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'responder_user_id', foreignKeyConstraintName: 'fk_review_responses_responder_user_id' })
  responderUser: Relation<User>;

  @Column({ name: 'body', type: 'text' })
  body: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
