import type { EntityManager } from 'typeorm';

export type VehicleStatus = 'pending_approval' | 'active' | 'inactive' | 'maintenance' | 'suspended' | 'retired';
export const VEHICLE_STATUSES: readonly VehicleStatus[] = ['pending_approval', 'active', 'inactive', 'maintenance', 'suspended', 'retired'];

/** Decision D-06: normalise only (uppercase, drop spaces and hyphens). No state-format regex is invented; the DB CHECK is ^[A-Z0-9]{6,20}$. */
export const normalizeRegistration = (raw: string): string => raw.toUpperCase().replace(/[\s-]+/g, '');
export const REGISTRATION_PATTERN = /^[A-Z0-9]{6,20}$/;

/**
 * Status transitions an administrator may request. `active` is reached ONLY through the dedicated activation endpoint
 * (vehicles:approve + compliance gate), never through the generic status endpoint. `retired` is final.
 *
 *   pending_approval -> active (activate) | retired
 *   active           -> inactive | maintenance | suspended | retired
 *   inactive         -> active (activate) | maintenance | suspended | retired
 *   maintenance      -> active (activate) | inactive | suspended | retired
 *   suspended        -> active (activate) | inactive | retired
 */
const MOVES: Record<VehicleStatus, readonly VehicleStatus[]> = {
  pending_approval: ['active', 'retired'],
  active: ['inactive', 'maintenance', 'suspended', 'retired'],
  inactive: ['active', 'maintenance', 'suspended', 'retired'],
  maintenance: ['active', 'inactive', 'suspended', 'retired'],
  suspended: ['active', 'inactive', 'retired'],
  retired: [],
};
export const canMove = (from: VehicleStatus, to: VehicleStatus): boolean => MOVES[from].includes(to);
export const movesFrom = (from: VehicleStatus): VehicleStatus[] => [...MOVES[from]];

/** Moves that need a written reason (audited). Going live again does not. */
export const REASON_REQUIRED: readonly VehicleStatus[] = ['inactive', 'maintenance', 'suspended', 'retired'];

/** Targets of the generic status endpoint (everything except `active`, which has its own endpoint). */
export const GENERIC_TARGETS = ['inactive', 'maintenance', 'suspended', 'retired'] as const;

export interface Commitments { futureBookingAssignments: number; activeStandingAssignments: number }

/**
 * Future commitments of a vehicle (decision D-16). Booking assignments still `offered` or `accepted` whose window has not ended,
 * and standing driver-vehicle assignments that are active and not ended. `retired` is refused while any exists; the other
 * non-active moves are allowed and REPORT the counts (nothing is cancelled automatically; operations reviews them).
 */
export async function vehicleCommitments(m: EntityManager, vehicleId: string): Promise<Commitments> {
  const r = (await m.query(
    `SELECT (SELECT count(*)::int FROM booking_assignments WHERE vehicle_id = $1 AND status IN ('offered','accepted') AND ends_at > now()) AS b,
            (SELECT count(*)::int FROM driver_vehicle_assignments WHERE vehicle_id = $1 AND status = 'active' AND (ends_at IS NULL OR ends_at > now())) AS s`,
    [vehicleId],
  ))[0];
  return { futureBookingAssignments: r.b, activeStandingAssignments: r.s };
}
