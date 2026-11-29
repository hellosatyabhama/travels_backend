import { recreateDatabase, createTestDataSource, TEST_DB_NAME } from './test-db';
import { seedReferenceData } from '../../../src/database/seeds/reference.seed';

/**
 * Builds a clean isolated database from the versioned migrations, then applies
 * the production-safe reference seeds. Runs once per `npm run test:db`.
 */
export default async function globalSetup(): Promise<void> {
  await recreateDatabase(TEST_DB_NAME);
  const ds = await createTestDataSource(TEST_DB_NAME);
  try {
    await ds.runMigrations({ transaction: 'all' });
    await seedReferenceData(ds);
  } finally {
    await ds.destroy();
  }
}
