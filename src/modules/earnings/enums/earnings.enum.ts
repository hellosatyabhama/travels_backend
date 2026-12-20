// @generated-by db-gen — do not edit by hand
export const CommissionRuleScope = {
  DEFAULT: 'default',
  FLEET_PARTNER: 'fleet_partner',
  DRIVER: 'driver',
} as const;
export type CommissionRuleScope = (typeof CommissionRuleScope)[keyof typeof CommissionRuleScope];

export const CommissionRuleStatus = {
  DRAFT: 'draft',
  ACTIVE: 'active',
  ARCHIVED: 'archived',
} as const;
export type CommissionRuleStatus = (typeof CommissionRuleStatus)[keyof typeof CommissionRuleStatus];

export const CommissionVersionStatus = {
  DRAFT: 'draft',
  PUBLISHED: 'published',
  RETIRED: 'retired',
} as const;
export type CommissionVersionStatus = (typeof CommissionVersionStatus)[keyof typeof CommissionVersionStatus];

export const DriverEarningStatus = {
  PENDING: 'pending',
  AVAILABLE: 'available',
  ON_HOLD: 'on_hold',
  SETTLED: 'settled',
  REVERSED: 'reversed',
} as const;
export type DriverEarningStatus = (typeof DriverEarningStatus)[keyof typeof DriverEarningStatus];

export const FleetPartnerEarningStatus = {
  PENDING: 'pending',
  AVAILABLE: 'available',
  ON_HOLD: 'on_hold',
  SETTLED: 'settled',
  REVERSED: 'reversed',
} as const;
export type FleetPartnerEarningStatus = (typeof FleetPartnerEarningStatus)[keyof typeof FleetPartnerEarningStatus];

export const FinancialLedgerEntryAccountType = {
  PLATFORM: 'platform',
  DRIVER: 'driver',
  FLEET_PARTNER: 'fleet_partner',
  CUSTOMER: 'customer',
} as const;
export type FinancialLedgerEntryAccountType = (typeof FinancialLedgerEntryAccountType)[keyof typeof FinancialLedgerEntryAccountType];

export const FinancialLedgerEntryEntryType = {
  TRIP_EARNING: 'trip_earning',
  COMMISSION: 'commission',
  CASH_COLLECTED: 'cash_collected',
  INCENTIVE: 'incentive',
  ADJUSTMENT: 'adjustment',
  PAYOUT: 'payout',
  REFUND: 'refund',
  REVERSAL: 'reversal',
  PAYMENT_RECEIVED: 'payment_received',
} as const;
export type FinancialLedgerEntryEntryType = (typeof FinancialLedgerEntryEntryType)[keyof typeof FinancialLedgerEntryEntryType];

export const FinancialLedgerEntryDirection = {
  DEBIT: 'debit',
  CREDIT: 'credit',
} as const;
export type FinancialLedgerEntryDirection = (typeof FinancialLedgerEntryDirection)[keyof typeof FinancialLedgerEntryDirection];

export const FinancialJournalClassification = {
  EARNING_RECOGNITION: 'earning_recognition',
  EARNING_REVERSAL: 'earning_reversal',
  PAYOUT_COMPLETION: 'payout_completion',
  PAYOUT_REVERSAL: 'payout_reversal',
  ADJUSTMENT: 'adjustment',
} as const;
export type FinancialJournalClassification = (typeof FinancialJournalClassification)[keyof typeof FinancialJournalClassification];
