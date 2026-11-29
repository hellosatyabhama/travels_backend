import { DataSource } from 'typeorm';
import { createTestDataSource } from './support/test-db';
import { diffAgainst } from '../../scripts/db-gen/verify';

describe('generator spec vs live schema', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  it('the spec (final intended schema) matches the migrated database exactly', async () => {
    const diffs = await diffAgainst(ds);
    expect(diffs.map((d) => `${d.kind}: ${d.detail}`)).toEqual([]);
  });
});
