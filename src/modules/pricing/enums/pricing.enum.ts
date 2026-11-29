// @generated-by db-gen — do not edit by hand
export const PricingComponentComponentKind = {
  CHARGE: 'charge',
  FEE: 'fee',
  TAX: 'tax',
  DISCOUNT: 'discount',
  ADJUSTMENT: 'adjustment',
} as const;
export type PricingComponentComponentKind = (typeof PricingComponentComponentKind)[keyof typeof PricingComponentComponentKind];

export const PricingComponentDefaultChargeStatus = {
  INCLUDED: 'included',
  ESTIMATED: 'estimated',
  PAYABLE_AT_ACTUAL: 'payable_at_actual',
} as const;
export type PricingComponentDefaultChargeStatus = (typeof PricingComponentDefaultChargeStatus)[keyof typeof PricingComponentDefaultChargeStatus];

export const PricingComponentStatus = {
  ACTIVE: 'active',
  INACTIVE: 'inactive',
} as const;
export type PricingComponentStatus = (typeof PricingComponentStatus)[keyof typeof PricingComponentStatus];

export const TaxRateTaxType = {
  CGST: 'cgst',
  SGST: 'sgst',
  IGST: 'igst',
  CESS: 'cess',
  TCS: 'tcs',
  OTHER: 'other',
} as const;
export type TaxRateTaxType = (typeof TaxRateTaxType)[keyof typeof TaxRateTaxType];

export const TaxRateStatus = {
  DRAFT: 'draft',
  ACTIVE: 'active',
  RETIRED: 'retired',
} as const;
export type TaxRateStatus = (typeof TaxRateStatus)[keyof typeof TaxRateStatus];

export const SurchargeRuleAdjustmentType = {
  FLAT: 'flat',
  PERCENT: 'percent',
} as const;
export type SurchargeRuleAdjustmentType = (typeof SurchargeRuleAdjustmentType)[keyof typeof SurchargeRuleAdjustmentType];

export const SurchargeRuleStatus = {
  DRAFT: 'draft',
  ACTIVE: 'active',
  INACTIVE: 'inactive',
} as const;
export type SurchargeRuleStatus = (typeof SurchargeRuleStatus)[keyof typeof SurchargeRuleStatus];
