// @generated-by db-gen — do not edit by hand
export const QuoteGuaranteeType = {
  CATEGORY: 'category',
  VEHICLE: 'vehicle',
} as const;
export type QuoteGuaranteeType = (typeof QuoteGuaranteeType)[keyof typeof QuoteGuaranteeType];

export const QuoteStatus = {
  ACTIVE: 'active',
  ACCEPTED: 'accepted',
  EXPIRED: 'expired',
  SUPERSEDED: 'superseded',
  CANCELLED: 'cancelled',
} as const;
export type QuoteStatus = (typeof QuoteStatus)[keyof typeof QuoteStatus];

export const QuoteItemItemType = {
  LEG: 'leg',
  DAY: 'day',
  PACKAGE: 'package',
  RETURN_LEG: 'return_leg',
} as const;
export type QuoteItemItemType = (typeof QuoteItemItemType)[keyof typeof QuoteItemItemType];

export const QuoteFareComponentLineKind = {
  CHARGE: 'charge',
  DISCOUNT: 'discount',
  TAX: 'tax',
} as const;
export type QuoteFareComponentLineKind = (typeof QuoteFareComponentLineKind)[keyof typeof QuoteFareComponentLineKind];

export const QuoteFareComponentChargeStatus = {
  INCLUDED: 'included',
  ESTIMATED: 'estimated',
  PAYABLE_AT_ACTUAL: 'payable_at_actual',
} as const;
export type QuoteFareComponentChargeStatus = (typeof QuoteFareComponentChargeStatus)[keyof typeof QuoteFareComponentChargeStatus];

export const QuoteStopStopType = {
  PICKUP: 'pickup',
  STOP: 'stop',
  DROP: 'drop',
  RETURN_PICKUP: 'return_pickup',
} as const;
export type QuoteStopStopType = (typeof QuoteStopStopType)[keyof typeof QuoteStopStopType];
