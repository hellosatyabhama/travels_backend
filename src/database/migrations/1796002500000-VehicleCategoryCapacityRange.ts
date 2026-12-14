import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 11.3 persistence gap (forward migration; spec: scripts/db-gen/spec/m02-m04.ts `vehicle_categories`).
 *
 * A vehicle category held a single `passenger_capacity` (the MAXIMUM passengers it can carry, driver excluded; it backs the
 * quote/booking capacity guard `fn_check_category_capacity`). The approved launch catalogue is expressed as ranges
 * (Compact SUV 4-5, SUV 6-7, Traveller 8-12, Mini Bus 13-16), and vehicle registration must validate a vehicle's actual seating against
 * its category. Without a lower bound a 4-seat car could be registered as a 16-seat Mini Bus, so the minimum is stored.
 *
 * `min_passenger_capacity` is NULLABLE: NULL means "no lower bound" and is the value of every existing row, so no data changes
 * and no existing record becomes invalid. The CHECK keeps the pair coherent (4 <= min <= max) inside the 4-16 MVP range already
 * enforced on the maximum. No trigger, no new table, no seed change.
 */
export class VehicleCategoryCapacityRange1796002500000 implements MigrationInterface {
  name = 'VehicleCategoryCapacityRange1796002500000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE vehicle_categories ADD COLUMN min_passenger_capacity smallint NULL`);
    await q.query(`ALTER TABLE vehicle_categories ADD CONSTRAINT ck_vehicle_categories_min_capacity_range
      CHECK (min_passenger_capacity IS NULL OR (min_passenger_capacity >= 4 AND min_passenger_capacity <= passenger_capacity))`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE vehicle_categories DROP CONSTRAINT ck_vehicle_categories_min_capacity_range`);
    await q.query(`ALTER TABLE vehicle_categories DROP COLUMN min_passenger_capacity`);
  }
}
