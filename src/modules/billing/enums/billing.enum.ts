// @generated-by db-gen — do not edit by hand
export const BillingProfileProfileType = {
  PLATFORM: 'platform',
  CUSTOMER: 'customer',
  FLEET_PARTNER: 'fleet_partner',
} as const;
export type BillingProfileProfileType = (typeof BillingProfileProfileType)[keyof typeof BillingProfileProfileType];

export const TaxPolicyVersionStatus = {
  DRAFT: 'draft',
  PUBLISHED: 'published',
  RETIRED: 'retired',
} as const;
export type TaxPolicyVersionStatus = (typeof TaxPolicyVersionStatus)[keyof typeof TaxPolicyVersionStatus];

export const TaxPolicyVersionTaxMode = {
  SPLIT_BOOKING_TAX: 'split_booking_tax',
  NO_TAX_APPROVED: 'no_tax_approved',
} as const;
export type TaxPolicyVersionTaxMode = (typeof TaxPolicyVersionTaxMode)[keyof typeof TaxPolicyVersionTaxMode];

export const TaxPolicyVersionRoundingMode = {
  HALF_UP: 'half_up',
  FLOOR: 'floor',
  CEIL: 'ceil',
} as const;
export type TaxPolicyVersionRoundingMode = (typeof TaxPolicyVersionRoundingMode)[keyof typeof TaxPolicyVersionRoundingMode];
