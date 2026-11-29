import 'reflect-metadata';
import dataSource from '../data-source';
import { seedReferenceData } from './reference.seed';
import { seedDevFixtures } from './dev-fixtures.seed';

/**
 * CLI: `npm run seed` (production-safe reference data)
 *      `npm run seed:dev` (reference data + clearly labelled development fixtures)
 * Never creates credentials. Safe to re-run.
 */
async function main(): Promise<void> {
  const withFixtures = process.argv.includes('--dev-fixtures');
  await dataSource.initialize();
  try {
    const report = await seedReferenceData(dataSource);
    console.log('reference seed ok', JSON.stringify(report));
    if (withFixtures) {
      console.log('dev fixtures ok', JSON.stringify(await seedDevFixtures(dataSource)));
    }
  } finally {
    await dataSource.destroy();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
