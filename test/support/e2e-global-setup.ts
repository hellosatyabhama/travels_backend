import { existsSync } from 'node:fs';
import { createTestDataSource, recreateDatabase } from '../database/support/test-db';
import { seedReferenceData } from '../../src/database/seeds/reference.seed';

/** Builds the isolated e2e database from the versioned migrations + production-safe reference seeds. */
export default async function globalSetup(): Promise<void> {
  if (existsSync('.env') && !process.env.DB_HOST) process.loadEnvFile('.env');
  const name = process.env.E2E_DB_DATABASE ?? 'sb_travels_test_auth';
  await recreateDatabase(name);
  const ds = await createTestDataSource(name);
  try {
    await ds.runMigrations({ transaction: 'all' });
    await seedReferenceData(ds);
  } finally {
    await ds.destroy();
  }
}
