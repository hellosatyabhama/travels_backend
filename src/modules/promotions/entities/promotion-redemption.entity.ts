// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { PromotionRedemptionStatus } from '../enums/promotions.enum';
import { Booking } from '../../bookings/entities/booking.entity';
import { Promotion } from './promotion.entity';
import { User } from '../../users/entities/user.entity';

/** Redemption of a promotion by a user for a booking (one per booking). */
@Entity('promotion_redemptions')
export class PromotionRedemption {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'promotion_id', type: 'uuid' })
  promotionId: string;

  @ManyToOne(() => Promotion, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'promotion_id', foreignKeyConstraintName: 'fk_promotion_redemptions_promotion_id' })
  promotion: Relation<Promotion>;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'fk_promotion_redemptions_user_id' })
  user: Relation<User>;

  @Column({ name: 'booking_id', type: 'uuid' })
  bookingId: string;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_promotion_redemptions_booking_id' })
  booking: Relation<Booking>;

  @Column({ name: 'discount_minor', type: 'bigint', transformer: bigintTransformer })
  discountMinor: bigint;

  @Column({ name: 'status', type: 'text' })
  status: PromotionRedemptionStatus;

  @Column({ name: 'redeemed_at', type: 'timestamptz', nullable: true })
  redeemedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
