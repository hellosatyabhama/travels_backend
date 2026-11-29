import type { DataSource } from 'typeorm';

/**
 * DEVELOPMENT-ONLY fixtures. Clearly labelled sample data so local screens are
 * not empty. Never run in production (guarded) and never contains credentials,
 * tariffs, fees, commissions or legal text.
 */
export async function seedDevFixtures(ds: DataSource): Promise<{ serviceAreas: number }> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Development fixtures must never be seeded in production');
  }
  return ds.transaction(async (m) => {
    await m.query(
      `INSERT INTO states (country_id, name, code, gst_state_code)
       SELECT id, 'Karnataka (DEV FIXTURE)', 'KA', '29' FROM countries WHERE iso2 = 'IN'
       ON CONFLICT (country_id, name) DO NOTHING`,
    );
    await m.query(
      `INSERT INTO cities (state_id, name, location)
       SELECT s.id, 'Bengaluru (DEV FIXTURE)', ST_SetSRID(ST_MakePoint(77.5946, 12.9716), 4326)
         FROM states s WHERE s.name = 'Karnataka (DEV FIXTURE)'
       ON CONFLICT (state_id, name) DO NOTHING`,
    );
    const res = await m.query(
      `INSERT INTO service_areas (city_id, code, name, boundary, status)
       SELECT c.id, 'DEV_SAMPLE_AREA', 'DEV FIXTURE sample area',
              ST_Multi(ST_MakeEnvelope(77.40, 12.80, 77.80, 13.15, 4326)), 'draft'
         FROM cities c WHERE c.name = 'Bengaluru (DEV FIXTURE)'
       ON CONFLICT (code) DO NOTHING RETURNING id`,
    );
    return { serviceAreas: res.length };
  });
}
