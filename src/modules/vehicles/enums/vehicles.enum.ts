// @generated-by db-gen — do not edit by hand
export const VehicleStatus = {
  PENDING_APPROVAL: 'pending_approval',
  ACTIVE: 'active',
  INACTIVE: 'inactive',
  MAINTENANCE: 'maintenance',
  SUSPENDED: 'suspended',
  RETIRED: 'retired',
} as const;
export type VehicleStatus = (typeof VehicleStatus)[keyof typeof VehicleStatus];

export const VehicleMaintenanceRecordMaintenanceType = {
  ROUTINE_SERVICE: 'routine_service',
  REPAIR: 'repair',
  ACCIDENT_REPAIR: 'accident_repair',
  INSPECTION: 'inspection',
  TYRE: 'tyre',
  OTHER: 'other',
} as const;
export type VehicleMaintenanceRecordMaintenanceType = (typeof VehicleMaintenanceRecordMaintenanceType)[keyof typeof VehicleMaintenanceRecordMaintenanceType];

export const VehicleMaintenanceRecordStatus = {
  SCHEDULED: 'scheduled',
  IN_PROGRESS: 'in_progress',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
} as const;
export type VehicleMaintenanceRecordStatus = (typeof VehicleMaintenanceRecordStatus)[keyof typeof VehicleMaintenanceRecordStatus];
