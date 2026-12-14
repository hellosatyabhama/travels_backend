import { ConflictException, UnprocessableEntityException } from '@nestjs/common';

/** Constraint name to a stable error. Messages never echo values from the request or the row. */
const UNIQUE: Record<string, { message: string; code: string }> = {
  uq_vehicle_categories_code: { message: 'A vehicle category with this code already exists', code: 'CATEGORY_CODE_IN_USE' },
  uq_fleet_partner_addresses_one_primary_per_type: { message: 'This partner already has a primary address of that type', code: 'PARTNER_PRIMARY_ADDRESS_CONFLICT' },
  ex_vehicle_document_policies_one_active_per_scope_period: { message: 'An active policy with the same scope already covers part of this period', code: 'POLICY_SCOPE_OVERLAP' },
  uq_vehicles_registration_live: { message: 'A vehicle with this registration number already exists', code: 'VEHICLE_REGISTRATION_IN_USE' },
  uq_driver_profiles_licence_hash_live: { message: 'This licence cannot be registered', code: 'LICENCE_UNAVAILABLE' }, // deliberately does not reveal another driver
  ex_driver_vehicle_assignments_driver_no_overlap: { message: 'DRIVER_ALREADY_ASSIGNED: the driver already has a standing vehicle assignment in this period', code: 'DRIVER_ALREADY_ASSIGNED' },
  ex_driver_vehicle_assignments_vehicle_no_overlap: { message: 'VEHICLE_ALREADY_ASSIGNED: the vehicle already has a standing driver in this period', code: 'VEHICLE_ALREADY_ASSIGNED' },
  ex_licence_vehicle_class_rules_one_active_per_pair_period: { message: 'LICENCE_RULE_OVERLAP: an active rule for this licence class and vehicle class already covers part of this period', code: 'LICENCE_RULE_OVERLAP' },
  ex_availability_blocks_no_overlap: { message: 'AVAILABILITY_CONFLICT: the resource already has an active block or booking in this period', code: 'AVAILABILITY_CONFLICT' },
  uq_tariff_plans_active_envelope: { message: 'TARIFF_PLAN_EXISTS: an active tariff plan with exactly this applicability already exists', code: 'TARIFF_PLAN_EXISTS' },
  uq_tariff_plans_code: { message: 'TARIFF_CODE_IN_USE: a tariff plan with this code already exists', code: 'TARIFF_CODE_IN_USE' },
  ex_tariff_versions_no_overlap_published: { message: 'TARIFF_VERSION_OVERLAP: another published version of this plan covers part of this period', code: 'TARIFF_VERSION_OVERLAP' },
  ex_tax_rates_no_overlap_active: { message: 'TAX_RATE_OVERLAP: an active rate with this code already covers part of this period', code: 'TAX_RATE_OVERLAP' },
  uq_routes_active_pair: { message: 'ROUTE_EXISTS: an active route between these places for this service type already exists', code: 'ROUTE_EXISTS' },
  uq_promotions_code_live: { message: 'PROMOTION_CODE_IN_USE: a promotion with this code already exists', code: 'PROMOTION_CODE_IN_USE' },
  uq_travel_packages_code: { message: 'PACKAGE_CODE_IN_USE: a package with this code already exists', code: 'PACKAGE_CODE_IN_USE' },
  uq_service_areas_code: { message: 'SERVICE_AREA_CODE_IN_USE: a service area with this code already exists', code: 'SERVICE_AREA_CODE_IN_USE' },
  uq_places_type_code: { message: 'PLACE_CODE_IN_USE: a place of this type with this code already exists', code: 'PLACE_CODE_IN_USE' },
  uq_places_provider_place: { message: 'PLACE_PROVIDER_ID_IN_USE: this provider place id is already registered', code: 'PLACE_PROVIDER_ID_IN_USE' },
  uq_fleet_partners_gstin_live: { message: 'A fleet partner with this GSTIN already exists', code: 'PARTNER_GSTIN_IN_USE' },
};

/**
 * Translates database integrity errors into API errors. Anything unrecognised is rethrown untouched so that it is
 * handled (and sanitised) by the global exception filter as an internal error.
 *   23505 unique violation        -> 409
 *   23P01 exclusion violation     -> 409 (overlapping window; used by later availability batches)
 *   23514 check violation         -> 422 (a rule the service should have prevented)
 */
export function mapFleetDbError(e: unknown): never {
  const err = e as { code?: string; constraint?: string };
  if (err?.code === '23505') {
    const known = err.constraint ? UNIQUE[err.constraint] : undefined;
    throw new ConflictException(known ?? { message: 'The request conflicts with an existing record', code: 'RESOURCE_CONFLICT' });
  }
  if (err?.code === '23P01') {
    const known = err.constraint ? UNIQUE[err.constraint] : undefined;
    throw new ConflictException(known ?? { message: 'The request overlaps an existing reservation', code: 'RESOURCE_OVERLAP' });
  }
  if (err?.code === '23514') throw new UnprocessableEntityException({ message: 'The request violates a data rule', code: 'DATA_RULE_VIOLATION' });
  throw e;
}
