// @generated-by db-gen — do not edit by hand
export const DocumentTypeOwnerType = {
  VEHICLE: 'vehicle',
  DRIVER: 'driver',
  FLEET_PARTNER: 'fleet_partner',
} as const;
export type DocumentTypeOwnerType = (typeof DocumentTypeOwnerType)[keyof typeof DocumentTypeOwnerType];

export const DocumentTypeStatus = {
  ACTIVE: 'active',
  INACTIVE: 'inactive',
} as const;
export type DocumentTypeStatus = (typeof DocumentTypeStatus)[keyof typeof DocumentTypeStatus];

export const VehicleDocumentStatus = {
  UPLOADED: 'uploaded',
  UNDER_REVIEW: 'under_review',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  EXPIRED: 'expired',
  SUPERSEDED: 'superseded',
} as const;
export type VehicleDocumentStatus = (typeof VehicleDocumentStatus)[keyof typeof VehicleDocumentStatus];

export const FleetPartnerDocumentStatus = {
  UPLOADED: 'uploaded',
  UNDER_REVIEW: 'under_review',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  EXPIRED: 'expired',
  SUPERSEDED: 'superseded',
} as const;
export type FleetPartnerDocumentStatus = (typeof FleetPartnerDocumentStatus)[keyof typeof FleetPartnerDocumentStatus];

export const VehicleDocumentPolicyVehicleClass = {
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
export type VehicleDocumentPolicyVehicleClass = (typeof VehicleDocumentPolicyVehicleClass)[keyof typeof VehicleDocumentPolicyVehicleClass];

export const VehicleDocumentPolicyRequirement = {
  REQUIRED: 'required',
  OPTIONAL: 'optional',
} as const;
export type VehicleDocumentPolicyRequirement = (typeof VehicleDocumentPolicyRequirement)[keyof typeof VehicleDocumentPolicyRequirement];

export const VehicleDocumentPolicyStatus = {
  DRAFT: 'draft',
  ACTIVE: 'active',
  RETIRED: 'retired',
} as const;
export type VehicleDocumentPolicyStatus = (typeof VehicleDocumentPolicyStatus)[keyof typeof VehicleDocumentPolicyStatus];

export const DriverDocumentStatus = {
  UPLOADED: 'uploaded',
  UNDER_REVIEW: 'under_review',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  EXPIRED: 'expired',
  SUPERSEDED: 'superseded',
} as const;
export type DriverDocumentStatus = (typeof DriverDocumentStatus)[keyof typeof DriverDocumentStatus];

export const DocumentVerificationAction = {
  SUBMITTED: 'submitted',
  REVIEW_STARTED: 'review_started',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  CHANGES_REQUESTED: 'changes_requested',
  EXPIRED: 'expired',
  SUPERSEDED: 'superseded',
} as const;
export type DocumentVerificationAction = (typeof DocumentVerificationAction)[keyof typeof DocumentVerificationAction];
