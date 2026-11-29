// @generated-by db-gen — do not edit by hand
export const InventoryHoldStatus = {
  ACTIVE: 'active',
  CONVERTED: 'converted',
  RELEASED: 'released',
  EXPIRED: 'expired',
} as const;
export type InventoryHoldStatus = (typeof InventoryHoldStatus)[keyof typeof InventoryHoldStatus];

export const InventoryReservationStatus = {
  CONFIRMED: 'confirmed',
  RELEASED: 'released',
  CANCELLED: 'cancelled',
} as const;
export type InventoryReservationStatus = (typeof InventoryReservationStatus)[keyof typeof InventoryReservationStatus];
