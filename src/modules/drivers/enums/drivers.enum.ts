// @generated-by db-gen — do not edit by hand
export const DriverProfileApprovalStatus = {
  PENDING_DOCUMENTS: 'pending_documents',
  UNDER_REVIEW: 'under_review',
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'changes_requested',
  SUSPENDED: 'suspended',
  REJECTED: 'rejected',
} as const;
export type DriverProfileApprovalStatus = (typeof DriverProfileApprovalStatus)[keyof typeof DriverProfileApprovalStatus];

export const DriverProfileEligibilityStatus = {
  INELIGIBLE: 'ineligible',
  ELIGIBLE: 'eligible',
} as const;
export type DriverProfileEligibilityStatus = (typeof DriverProfileEligibilityStatus)[keyof typeof DriverProfileEligibilityStatus];

export const DriverProfileAvailabilityStatus = {
  OFFLINE: 'offline',
  ONLINE: 'online',
} as const;
export type DriverProfileAvailabilityStatus = (typeof DriverProfileAvailabilityStatus)[keyof typeof DriverProfileAvailabilityStatus];

export const DriverStatusHistoryStatusType = {
  APPROVAL: 'approval',
  ELIGIBILITY: 'eligibility',
  AVAILABILITY: 'availability',
} as const;
export type DriverStatusHistoryStatusType = (typeof DriverStatusHistoryStatusType)[keyof typeof DriverStatusHistoryStatusType];

export const DriverVehicleAssignmentStatus = {
  ACTIVE: 'active',
  ENDED: 'ended',
} as const;
export type DriverVehicleAssignmentStatus = (typeof DriverVehicleAssignmentStatus)[keyof typeof DriverVehicleAssignmentStatus];

export const LicenceVehicleClassRuleVehicleClass = {
  HATCHBACK: 'hatchback',
  SEDAN: 'sedan',
  SUV: 'suv',
  MPV: 'mpv',
  VAN: 'van',
  TEMPO_TRAVELLER: 'tempo_traveller',
  MINI_BUS: 'mini_bus',
  MOTORCYCLE: 'motorcycle',
  SCOOTER: 'scooter',
  OTHER: 'other',
} as const;
export type LicenceVehicleClassRuleVehicleClass = (typeof LicenceVehicleClassRuleVehicleClass)[keyof typeof LicenceVehicleClassRuleVehicleClass];

export const LicenceVehicleClassRuleStatus = {
  DRAFT: 'draft',
  ACTIVE: 'active',
  RETIRED: 'retired',
} as const;
export type LicenceVehicleClassRuleStatus = (typeof LicenceVehicleClassRuleStatus)[keyof typeof LicenceVehicleClassRuleStatus];
