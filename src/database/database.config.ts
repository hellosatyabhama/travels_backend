import { SafeTypeOrmLogger } from './safe-typeorm-logger';
import { ConfigService } from '@nestjs/config';
import { DataSourceOptions } from 'typeorm';
import { join } from 'node:path';

export function databaseOptions(
  config: ConfigService,
): DataSourceOptions {
  return {
    type: 'postgres',
    host: config.getOrThrow<string>('DB_HOST'),
    port: config.get<number>('DB_PORT', 5433),
    username: config.getOrThrow<string>('DB_USERNAME'),
    password: config.getOrThrow<string>('DB_PASSWORD'),
    database: config.getOrThrow<string>('DB_DATABASE'),

    entities: [
      join(__dirname, '../modules/**/*.entity{.ts,.js}'),
      join(__dirname, '../infrastructure/**/*.entity{.ts,.js}'),
    ],

    migrations: [
      join(__dirname, 'migrations/*{.ts,.js}'),
    ],

    migrationsTableName: 'schema_migrations',
    migrationsTransactionMode: 'all',

    synchronize: false,
    migrationsRun: false,
    dropSchema: false,
    logging: ['error', 'warn'],
    logger: new SafeTypeOrmLogger(),

    poolSize: 10,
    connectTimeoutMS: 10000,

    extra: {
      idleTimeoutMillis: 30000,
      statement_timeout: 30000,
      options: '-c timezone=UTC',
    },
  };
}
