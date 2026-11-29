// @generated-by db-gen — do not edit by hand
export const PromotionDiscountType = {
  PERCENT: 'percent',
  FLAT: 'flat',
} as const;
export type PromotionDiscountType = (typeof PromotionDiscountType)[keyof typeof PromotionDiscountType];

export const PromotionStatus = {
  DRAFT: 'draft',
  ACTIVE: 'active',
  PAUSED: 'paused',
  EXPIRED: 'expired',
} as const;
export type PromotionStatus = (typeof PromotionStatus)[keyof typeof PromotionStatus];

export const PromotionRedemptionStatus = {
  RESERVED: 'reserved',
  REDEEMED: 'redeemed',
  RELEASED: 'released',
} as const;
export type PromotionRedemptionStatus = (typeof PromotionRedemptionStatus)[keyof typeof PromotionRedemptionStatus];
