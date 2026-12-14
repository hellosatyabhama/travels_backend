/**
 * Controlled maintenance for encrypted identifiers. DRY-RUN unless --apply is given. Never prints values, keys or ciphertext.
 *
 *   npm run sensitive:backfill -- [--apply] [--batch 100] [--field fleet_partner.pan]
 *   npm run sensitive:rotate   -- [--apply] [--batch 100] [--field driver_profile.licence_number]
 *
 * backfill: encrypts legacy plaintext columns and clears the plaintext only after read-back verification (same transaction).
 * rotate:   re-encrypts values stored under an older key version with the active key. Keep old keys in SENSITIVE_DATA_PREVIOUS_KEYS
 *           until a run reports remaining = 0 AND every backup that may need restoring has been accounted for.
 */
import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';

if (existsSync('.env') && !process.env.DB_HOST) process.loadEnvFile('.env');
process.env.AUTH_MAIL_WORKER_ENABLED = 'false';
process.env.OUTBOX_DISPATCH_ENABLED = 'false';
process.env.DOCUMENT_SCAN_WORKER_ENABLED = 'false';
process.env.DOCUMENT_SCAN_SWEEP_ENABLED = 'false';

async function main(): Promise<void> {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd !== 'backfill' && cmd !== 'rotate') throw new Error('Usage: maintain.ts <backfill|rotate> [--apply] [--batch N] [--field id]');
  const opts: { apply: boolean; batchSize: number; fields?: any[] } = { apply: false, batchSize: 100 };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--apply') opts.apply = true;
    else if (args[i] === '--batch') opts.batchSize = Math.min(1000, Math.max(1, Number(args[++i])));
    else if (args[i] === '--field') (opts.fields ??= []).push(args[++i]);
    else throw new Error(`Unknown argument ${args[i]}`);
  }
  const { AppModule } = require('../../src/app.module') as typeof import('../../src/app.module');
  const { SensitiveMaintenanceService } = require('../../src/infrastructure/sensitive/sensitive-maintenance.service') as typeof import('../../src/infrastructure/sensitive/sensitive-maintenance.service');
  const { SensitiveDataService } = require('../../src/infrastructure/sensitive/sensitive-data.service') as typeof import('../../src/infrastructure/sensitive/sensitive-data.service');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  try {
    if (!app.get(SensitiveDataService).configured) throw new Error('SENSITIVE_DATA_KEY / SENSITIVE_BLIND_INDEX_KEY are not configured');
    const svc = app.get(SensitiveMaintenanceService);
    const reports = cmd === 'backfill' ? await svc.backfill(opts) : await svc.rotate(opts);
    console.table(reports.map((r) => ({ field: r.field, mode: r.mode, scanned: r.scanned, converted: r.converted, failed: r.failed, remaining: r.remaining, failures: JSON.stringify(r.failures) })));
    if (!opts.apply) console.log('Dry run: nothing was changed. Re-run with --apply to convert.');
    if (reports.some((r) => r.failed)) process.exitCode = 2;
  } finally {
    await app.close();
  }
}
main().catch((e) => { console.error(e instanceof Error ? e.message : 'failed'); process.exit(1); });
