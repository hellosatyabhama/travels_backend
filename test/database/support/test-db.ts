import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { Client } from 'pg';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { databaseOptions } from '../../../src/database/database.config';

if (existsSync('.env') && !process.env.DB_HOST) {
  process.loadEnvFile('.env');
}

export const TEST_DB_NAME = process.env.TEST_DB_DATABASE ?? 'sb_travels_test';
export const ROLLBACK_DB_NAME = `${TEST_DB_NAME}_rollback`;

/** Safety: destructive test operations may only ever touch disposable *_test databases on localhost. */
export function assertDisposable(dbName: string): void {
  const host = process.env.DB_HOST ?? '127.0.0.1';
  if (!/_test(_[a-z]+)?$/.test(dbName) || !['127.0.0.1', 'localhost'].includes(host)) {
    throw new Error(`Refusing destructive operation on database "${dbName}" at host "${host}"`);
  }
}

export function buildOptions(dbName = TEST_DB_NAME) {
  const env: Record<string, unknown> = { ...process.env, DB_DATABASE: dbName };
  return { ...databaseOptions(new ConfigService(env)), logging: false as const };
}

export async function recreateDatabase(dbName: string): Promise<void> {
  assertDisposable(dbName);
  const admin = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT ?? 5433),
    user: process.env.DB_USERNAME, password: process.env.DB_PASSWORD, database: 'postgres',
  });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${dbName}"`);
  } finally {
    await admin.end();
  }
}

export async function createTestDataSource(dbName = TEST_DB_NAME): Promise<DataSource> {
  assertDisposable(dbName);
  const ds = new DataSource(buildOptions(dbName));
  return ds.initialize();
}
