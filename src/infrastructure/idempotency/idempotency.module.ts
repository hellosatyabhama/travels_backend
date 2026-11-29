import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { IdempotencyRecord } from './entities';

/**
 * Persistence registration for idempotency records (shared infrastructure, no
 * domain owner: payments, bookings and refunds all use it). It exposes the
 * repository only. Request interception, fingerprinting and replay logic are
 * implemented in a later phase and will be added as providers here.
 *
 * Hand-written: scripts/db-gen never edits this file.
 */
@Module({
  imports: [TypeOrmModule.forFeature([IdempotencyRecord])],
  exports: [TypeOrmModule],
})
export class IdempotencyModule {}
