import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { IdempotencyRecord } from './entities';
import { IdempotencyService } from './idempotency.service';

/**
 * Persistence registration for idempotency records (shared infrastructure, no
 * domain owner: payments, bookings and refunds all use it). It exposes the
 * repository only. Request interception, fingerprinting and replay logic are
 * are provided by IdempotencyService (Phase 13).
 *
 * Hand-written: scripts/db-gen never edits this file.
 */
@Module({
  imports: [TypeOrmModule.forFeature([IdempotencyRecord])],
  providers: [IdempotencyService],
  exports: [TypeOrmModule, IdempotencyService],
})
export class IdempotencyModule {}
