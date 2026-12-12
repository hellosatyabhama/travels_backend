import { Logger as NestLogger } from '@nestjs/common';
import type { Logger, QueryRunner } from 'typeorm';

/**
 * TypeORM's default logger prints failed queries WITH their bound parameters, which for authentication
 * statements means email addresses, hashes and identifiers end up in log files. This logger records the
 * database error text and the statement shape only; parameters are never logged.
 */
export class SafeTypeOrmLogger implements Logger {
  private readonly out = new NestLogger('Database');

  logQuery(): void {}
  logQueryError(error: string | Error, query: string, _parameters?: unknown[], _queryRunner?: QueryRunner): void {
    const message = typeof error === 'string' ? error : error.message;
    this.out.error(`query failed: ${message.slice(0, 200)} :: ${query.replace(/\s+/g, ' ').slice(0, 80)}`);
  }
  logQuerySlow(time: number, query: string, _parameters?: unknown[]): void {
    this.out.warn(`slow query ${time}ms :: ${query.replace(/\s+/g, ' ').slice(0, 80)}`);
  }
  logSchemaBuild(message: string): void { this.out.log(message); }
  logMigration(message: string): void { this.out.log(message); }
  log(_level: 'log' | 'info' | 'warn', _message: unknown): void {}
}
