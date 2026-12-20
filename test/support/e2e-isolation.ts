import { createHash } from 'node:crypto';
import { Client } from 'pg';

/**
 * Per-file database isolation for the e2e suites (opt-in: `npm run test:e2e:isolated`). Every test FILE runs against its own database, cloned from the migrated + seeded
 * template that the global setup builds once (CREATE DATABASE ... TEMPLATE is a file copy: about a second). Nothing a suite publishes, retires, creates or locks can be seen by
 * another suite, which removes the shared-fixture interference (for example the cancellation policies the factory leaves published, which make a later suite fail with
 * CANCELLATION_POLICY_AMBIGUOUS). Production code is untouched. Clones are disposable (name `sb_travels_test_iso_<hash of the file>`) and are dropped by the next global setup.
 * Runs after the environment is set up and BEFORE the test file is imported, so DB_DATABASE is already the clone when the application module is created.
 */
const template = process.env.E2E_DB_DATABASE ?? 'sb_travels_test_auth';
const testPath = (expect.getState().testPath ?? 'unknown') as string;
const clone = `sb_travels_test_iso_${createHash('sha1').update(testPath).digest('hex').slice(0, 10)}`;
if (!/^sb_travels_test_/.test(template) || !['127.0.0.1', 'localhost'].includes(process.env.DB_HOST ?? '127.0.0.1')) throw new Error('e2e isolation only runs against disposable local test databases');
process.env.DB_DATABASE = clone;

beforeAll(async () => {
  const admin = new Client({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT ?? 5433), user: process.env.DB_USERNAME, password: process.env.DB_PASSWORD, database: 'postgres' });
  await admin.connect();
  try {
    await admin.query('SELECT pg_advisory_lock(918273)'); // a template can be cloned by one session at a time
    await admin.query(`DROP DATABASE IF EXISTS "${clone}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${clone}" TEMPLATE "${template}"`);
    await admin.query('SELECT pg_advisory_unlock(918273)');
  } finally { await admin.end(); }
}, 120_000);
