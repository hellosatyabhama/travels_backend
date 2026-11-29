import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Partition boundaries must not depend on the caller's session TimeZone.
 * fn_create_driver_location_partition cast a date to timestamptz in the SESSION zone, so a
 * maintenance session running with TimeZone = Asia/Kolkata would create a partition whose
 * bounds are 18:30 UTC the previous day, overlapping or leaving a gap against the UTC-midnight
 * partitions that already exist. Boundaries are now always midnight UTC.
 * (Hand-written forward migration; SQL copied from the spec. Existing partitions are untouched.)
 */
export class PartitionTimezone1796001900000 implements MigrationInterface {
  name = 'PartitionTimezone1796001900000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION fn_create_driver_location_partition(p_month date) RETURNS text LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
      DECLARE
        v_start date := date_trunc('month', p_month)::date;
        v_end date := (date_trunc('month', p_month) + interval '1 month')::date;
        v_name text := 'driver_locations_' || to_char(v_start, 'YYYYMM');
      BEGIN
        EXECUTE format('CREATE TABLE IF NOT EXISTS %I PARTITION OF driver_locations FOR VALUES FROM (%L) TO (%L)',
          v_name, (v_start::timestamp AT TIME ZONE 'UTC'), (v_end::timestamp AT TIME ZONE 'UTC'));
        RETURN v_name;
      END
      $$
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION fn_create_driver_location_partition(p_month date) RETURNS text LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
      DECLARE
        v_start date := date_trunc('month', p_month)::date;
        v_end date := (date_trunc('month', p_month) + interval '1 month')::date;
        v_name text := 'driver_locations_' || to_char(v_start, 'YYYYMM');
      BEGIN
        EXECUTE format('CREATE TABLE IF NOT EXISTS %I PARTITION OF driver_locations FOR VALUES FROM (%L) TO (%L)',
          v_name, v_start::timestamptz, v_end::timestamptz);
        RETURN v_name;
      END
      $$
    `);
  }
}
