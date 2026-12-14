// @generated-by db-gen — do not edit by hand
export const VehicleCategoryVehicleClass = {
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
export type VehicleCategoryVehicleClass = (typeof VehicleCategoryVehicleClass)[keyof typeof VehicleCategoryVehicleClass];

export const VehicleCategoryStatus = {
  DRAFT: 'draft',
  ACTIVE: 'active',
  INACTIVE: 'inactive',
} as const;
export type VehicleCategoryStatus = (typeof VehicleCategoryStatus)[keyof typeof VehicleCategoryStatus];

export const VehicleCategoryOperatingEligibility = {
  ELIGIBLE: 'eligible',
  COMPLIANCE_PENDING: 'compliance_pending',
} as const;
export type VehicleCategoryOperatingEligibility = (typeof VehicleCategoryOperatingEligibility)[keyof typeof VehicleCategoryOperatingEligibility];
