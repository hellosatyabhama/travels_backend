import type { DataSource, EntityManager } from 'typeorm';
import { DbFactory } from '../../../src/database/factories/db-factory';

/** Runs `fn` inside a transaction that is ALWAYS rolled back, so tests never leak data. */
export async function inTx<T>(ds: DataSource, fn: (m: EntityManager, f: DbFactory) => Promise<T>): Promise<T> {
  const qr = ds.createQueryRunner();
  await qr.connect();
  await qr.startTransaction();
  try {
    return await fn(qr.manager, new DbFactory(qr.manager));
  } finally {
    await qr.rollbackTransaction();
    await qr.release();
  }
}

/** Asserts that `fn` fails with a database error matching `pattern`, without poisoning the transaction. */
export async function dbError(m: EntityManager, fn: () => Promise<unknown>, pattern: RegExp | string): Promise<void> {
  await m.query('SAVEPOINT expect_error');
  let error: unknown;
  try {
    await fn();
  } catch (e) {
    error = e;
  }
  await m.query('ROLLBACK TO SAVEPOINT expect_error');
  if (!error) throw new Error(`Expected a database error matching ${pattern} but the statement succeeded`);
  const msg = `${(error as Error).message} ${(error as any).constraint ?? ''} ${(error as any).code ?? ''}`;
  if (!(pattern instanceof RegExp ? pattern.test(msg) : msg.includes(pattern))) {
    throw new Error(`Database error did not match ${pattern}: ${msg}`);
  }
}

export const q = (m: EntityManager, sql: string, params: unknown[] = []) => m.query(sql, params);
export const ARGON = '$argon2id$v=19$m=65536,t=3,p=4$c29tZXNhbHQ$aGFzaGhhc2hoYXNoaGFzaA';
