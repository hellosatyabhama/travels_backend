// @generated-by db-gen — do not edit by hand
export const PolicyDefinitionPolicyType = {
  CANCELLATION: 'cancellation',
  RESCHEDULING: 'rescheduling',
  NO_SHOW: 'no_show',
} as const;
export type PolicyDefinitionPolicyType = (typeof PolicyDefinitionPolicyType)[keyof typeof PolicyDefinitionPolicyType];

export const PolicyVersionStatus = {
  DRAFT: 'draft',
  PUBLISHED: 'published',
  RETIRED: 'retired',
} as const;
export type PolicyVersionStatus = (typeof PolicyVersionStatus)[keyof typeof PolicyVersionStatus];

export const CancellationPolicyRuleChargeType = {
  NONE: 'none',
  FLAT: 'flat',
  PERCENT_OF_TOTAL: 'percent_of_total',
  PERCENT_OF_PAID: 'percent_of_paid',
} as const;
export type CancellationPolicyRuleChargeType = (typeof CancellationPolicyRuleChargeType)[keyof typeof CancellationPolicyRuleChargeType];

export const ReschedulingPolicyRuleFeeType = {
  NONE: 'none',
  FLAT: 'flat',
  PERCENT_OF_TOTAL: 'percent_of_total',
} as const;
export type ReschedulingPolicyRuleFeeType = (typeof ReschedulingPolicyRuleFeeType)[keyof typeof ReschedulingPolicyRuleFeeType];
