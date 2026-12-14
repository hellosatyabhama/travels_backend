import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 11.3 revision (decisions D-25 / D-26): the launch catalogue now includes Bike and Scooty, each carrying exactly one
 * passenger besides the rider (chauffeur-driven model). Forward migration; spec: m02-m04.ts `vehicle_categories`, m05-fleet.ts `vehicles`.
 *
 * 1. Passenger capacity range 4-16 becomes 1-16 on vehicle_categories (max and min) and on vehicles.seating_capacity. Capacity
 *    always excludes the driver or rider. No category-specific rule is hard-coded: the range is simply wider.
 * 2. vehicle_class gains `motorcycle` and `scooter`. Two-wheelers must not be filed under car classes (hatchback, sedan, ...)
 *    or `other`, and the check list is the only place those values are enumerated.
 * No data changes: every existing row (4-16) satisfies the wider ranges. Quotes and bookings already allow 1-16 passengers
 * (`passenger_count` positive, <= 16) and are guarded by fn_check_category_capacity, so they need no change.
 * Luggage and air conditioning were never mandatory in the schema (luggage defaults to 0, `ac_available` is a free boolean).
 *
 * down(): restores the 4-16 ranges and the old class list. It FAILS (by design, nothing is rewritten) if rows that use the new
 * range or classes exist; they must be re-categorised or removed first.
 */
export class TwoWheelerCatalogue1796002600000 implements MigrationInterface {
  name = 'TwoWheelerCatalogue1796002600000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE vehicle_categories DROP CONSTRAINT ck_vehicle_categories_min_capacity_range, DROP CONSTRAINT ck_vehicle_categories_capacity_range,
                                                  DROP CONSTRAINT ck_vehicle_categories_vehicle_class`);
    await q.query(`ALTER TABLE vehicle_categories
      ADD CONSTRAINT ck_vehicle_categories_capacity_range CHECK (passenger_capacity BETWEEN 1 AND 16),
      ADD CONSTRAINT ck_vehicle_categories_min_capacity_range CHECK (min_passenger_capacity IS NULL OR (min_passenger_capacity >= 1 AND min_passenger_capacity <= passenger_capacity)),
      ADD CONSTRAINT ck_vehicle_categories_vehicle_class CHECK (vehicle_class IN ('hatchback','sedan','suv','mpv','van','tempo_traveller','mini_bus','motorcycle','scooter','other'))`);
    await q.query(`ALTER TABLE vehicles DROP CONSTRAINT ck_vehicles_seating_range`);
    await q.query(`ALTER TABLE vehicles ADD CONSTRAINT ck_vehicles_seating_range CHECK (seating_capacity BETWEEN 1 AND 16)`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE vehicles DROP CONSTRAINT ck_vehicles_seating_range`);
    await q.query(`ALTER TABLE vehicles ADD CONSTRAINT ck_vehicles_seating_range CHECK (seating_capacity BETWEEN 4 AND 16)`);
    await q.query(`ALTER TABLE vehicle_categories DROP CONSTRAINT ck_vehicle_categories_min_capacity_range, DROP CONSTRAINT ck_vehicle_categories_capacity_range,
                                                  DROP CONSTRAINT ck_vehicle_categories_vehicle_class`);
    await q.query(`ALTER TABLE vehicle_categories
      ADD CONSTRAINT ck_vehicle_categories_capacity_range CHECK (passenger_capacity BETWEEN 4 AND 16),
      ADD CONSTRAINT ck_vehicle_categories_min_capacity_range CHECK (min_passenger_capacity IS NULL OR (min_passenger_capacity >= 4 AND min_passenger_capacity <= passenger_capacity)),
      ADD CONSTRAINT ck_vehicle_categories_vehicle_class CHECK (vehicle_class IN ('hatchback','sedan','suv','mpv','van','tempo_traveller','mini_bus','other'))`);
  }
}
