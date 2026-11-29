// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, DeleteDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { PromotionDiscountType, PromotionStatus } from '../enums/promotions.enum';

/** Promo codes with validity and redemption limits. */
@Entity('promotions')
export class Promotion {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'code', type: 'varchar', length: 40 })
  code: string;

  @Column({ name: 'name', type: 'varchar', length: 150 })
  name: string;

  @Column({ name: 'description', type: 'text', nullable: true })
  description: string | null;

  @Column({ name: 'discount_type', type: 'text' })
  discountType: PromotionDiscountType;

  @Column({ name: 'discount_bps', type: 'integer', nullable: true })
  discountBps: number | null;

  @Column({ name: 'discount_amount_minor', type: 'bigint', transformer: bigintTransformer, nullable: true })
  discountAmountMinor: bigint | null;

  @Column({ name: 'max_discount_minor', type: 'bigint', transformer: bigintTransformer, nullable: true })
  maxDiscountMinor: bigint | null;

  @Column({ name: 'min_booking_amount_minor', type: 'bigint', transformer: bigintTransformer })
  minBookingAmountMinor: bigint;

  @Column({ name: 'valid_from', type: 'timestamptz' })
  validFrom: Date;

  @Column({ name: 'valid_until', type: 'timestamptz' })
  validUntil: Date;

  @Column({ name: 'total_redemption_limit', type: 'integer', nullable: true })
  totalRedemptionLimit: number | null;

  @Column({ name: 'per_user_limit', type: 'integer', nullable: true })
  perUserLimit: number | null;

  @Column({ name: 'status', type: 'text' })
  status: PromotionStatus;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz' })
  deletedAt: Date | null;
}
