import { existsSync } from 'node:fs';
import { Client } from 'pg';
import { createTestDataSource, recreateDatabase } from '../database/support/test-db';
import { seedReferenceData } from '../../src/database/seeds/reference.seed';

/** Builds the isolated e2e database from the versioned migrations + production-safe reference seeds. */
export default async function globalSetup(): Promise<void> {
  if (existsSync('.env') && !process.env.DB_HOST) process.loadEnvFile('.env');
  const name = process.env.E2E_DB_DATABASE ?? 'sb_travels_test_auth';
  // clones left by earlier isolated runs (test/support/e2e-isolation.ts) are disposable: drop them
  const admin = new Client({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT ?? 5433), user: process.env.DB_USERNAME, password: process.env.DB_PASSWORD, database: 'postgres' });
  await admin.connect();
  try { for (const r of (await admin.query(`SELECT datname FROM pg_database WHERE datname LIKE 'sb\\_travels\\_test\\_iso\\_%'`)).rows) await admin.query(`DROP DATABASE IF EXISTS "${r.datname}" WITH (FORCE)`); } finally { await admin.end(); }
  await recreateDatabase(name);
  const ds = await createTestDataSource(name);
  try {
    await ds.runMigrations({ transaction: 'all' });
    await seedReferenceData(ds);
  } finally {
    await ds.destroy();
  }
}
