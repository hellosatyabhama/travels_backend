import type { EntityManager } from 'typeorm';

/**
 * Vehicle category rules shared by category administration (11.3) and, later, vehicle registration (11.8).
 *
 * Capacity semantics (schema: vehicle_categories.min_passenger_capacity / passenger_capacity):
 *  - both count PASSENGERS, the driver excluded; `passenger_capacity` is the MAXIMUM and also backs the quote/booking guard
 *    `fn_check_category_capacity`; `min_passenger_capacity` is the lowest seating the category accepts (NULL = no lower bound)
 *  - the supported range is 1..16 (CHECK constraints; 1 = a single passenger behind the rider of a two-wheeler)
 *  - categories may overlap (a 4-seat Sedan and a 4-5 seat Compact SUV are both valid); nothing here hard-codes a category
 */
export const MVP_MIN_PASSENGERS = 1;
export const MVP_MAX_PASSENGERS = 16;

export type CategoryStatus = 'draft' | 'active' | 'inactive';
/**
 * Commercial operating eligibility is a SECOND axis, separate from `status` (decision D-29). `status = active` lets staff register
 * vehicles in a category; only `status = active AND operating_eligibility = eligible` may be offered to customers or used for new
 * assignments. `compliance_pending` = jurisdiction-specific compliance has not been verified (nothing is assumed lawful).
 */
export type OperatingEligibility = 'eligible' | 'compliance_pending';
/** Classes that start (and are forced back to) `compliance_pending`. Existing rows were set by migration CategoryOperatingEligibility. */
export const CLASSES_REQUIRING_COMPLIANCE_VERIFICATION: readonly string[] = ['motorcycle', 'scooter'];
export const defaultOperatingEligibility = (vehicleClass: string): OperatingEligibility =>
  CLASSES_REQUIRING_COMPLIANCE_VERIFICATION.includes(vehicleClass) ? 'compliance_pending' : 'eligible';
/** The single predicate every consumer (search, booking, assignment) must use to offer a category for NEW customer-facing use. */
export const categoryOfferable = (c: { status: string; operatingEligibility: string }): boolean => c.status === 'active' && c.operatingEligibility === 'eligible';
export type CategoryAction = 'activate' | 'deactivate';

export interface CapacityRange { min: number | null; max: number }

/** Null when the range is coherent, otherwise a stable machine-readable reason. */
export function capacityRangeProblem(r: CapacityRange): 'OUT_OF_MVP_RANGE' | 'MIN_ABOVE_MAX' | null {
  const lo = r.min ?? MVP_MIN_PASSENGERS;
  if (r.max < MVP_MIN_PASSENGERS || r.max > MVP_MAX_PASSENGERS || lo < MVP_MIN_PASSENGERS) return 'OUT_OF_MVP_RANGE';
  if (lo > r.max) return 'MIN_ABOVE_MAX';
  return null;
}

/**
 * Contract for vehicle registration (11.8): a vehicle's actual seating must lie inside its category's range.
 * `seating` is the number of PASSENGER seats (driver excluded) as stated on the vehicle record.
 */
export function seatingFitsCategory(seating: number, r: CapacityRange): boolean {
  return Number.isInteger(seating) && seating >= (r.min ?? MVP_MIN_PASSENGERS) && seating <= r.max;
}

/** Status table. Nothing is ever deleted; `inactive` keeps every historical reference intact. */
const TRANSITIONS: Record<CategoryAction, CategoryStatus[]> = {
  activate: ['draft', 'inactive'],
  deactivate: ['draft', 'active'],
};
export const nextCategoryStatus = (action: CategoryAction, from: CategoryStatus): CategoryStatus | null =>
  TRANSITIONS[action].includes(from) ? (action === 'activate' ? 'active' : 'inactive') : null;
export const allowedCategoryActions = (from: CategoryStatus): CategoryAction[] =>
  (Object.keys(TRANSITIONS) as CategoryAction[]).filter((a) => TRANSITIONS[a].includes(from));

/**
 * Completeness gate for `active`: a specific vehicle class and a name. Zero luggage is a legitimate allowance (two-wheelers) and
 * air conditioning is never required. Draft placeholders (class `other`) cannot be activated by accident.
 */
export function completenessProblems(c: { vehicleClass: string; name: string }): string[] {
  const out: string[] = [];
  if (c.vehicleClass === 'other') out.push('vehicleClass must be set to a specific class');
  if (!c.name.trim()) out.push('name must be set');
  return out;
}

export interface CategoryForVehicle { id: string; status: CategoryStatus; operatingEligibility: OperatingEligibility; min: number | null; max: number }

/**
 * For the vehicle registration batch: reads the category under a SHARED row lock, inside the caller's transaction.
 * Category capacity/status updates take the same row FOR UPDATE, so a vehicle can never be validated against a range that is
 * changed underneath it, and a capacity change can never miss a vehicle that is being registered concurrently.
 * Returns null when the category does not exist (or is soft-deleted). The caller must reject non-`active` categories for
 * NEW registrations and check `seatingFitsCategory`.
 */
export async function lockCategoryForVehicle(m: EntityManager, categoryId: string): Promise<CategoryForVehicle | null> {
  const r = (await m.query(
    `SELECT id, status, operating_eligibility, min_passenger_capacity, passenger_capacity FROM vehicle_categories WHERE id = $1 AND deleted_at IS NULL FOR SHARE`,
    [categoryId],
  ))[0];
  return r ? { id: r.id, status: r.status, operatingEligibility: r.operating_eligibility, min: r.min_passenger_capacity, max: r.passenger_capacity } : null;
}
