import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { cfgBool, cfgPosInt } from '../dispatch/dispatch-support';
import { AssignmentsService } from './assignments.service';

/**
 * Expires unanswered offers. OFF unless ASSIGNMENT_EXPIRY_WORKER_ENABLED=true AND ASSIGNMENT_ACCEPT_WINDOW_MINUTES is set (no commercial default is
 * invented: decision DX-01). One advisory lock allows one run across instances. Correctness never depends on it: acceptance itself refuses an
 * expired offer, so a late sweep only tidies the queue.
 */
@Injectable()
export class AssignmentExpiryWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AssignmentExpiryWorker.name);
  private timer?: NodeJS.Timeout; private running?: Promise<number>; private stopping = false;
  constructor(private readonly ds: DataSource, private readonly cfg: ConfigService, private readonly svc: AssignmentsService) {}

  onModuleInit(): void {
    if (!cfgBool(this.cfg, 'ASSIGNMENT_EXPIRY_WORKER_ENABLED') || !cfgPosInt(this.cfg, 'ASSIGNMENT_ACCEPT_WINDOW_MINUTES')) return;
    this.timer = setInterval(() => { void this.tick(); }, 60_000); this.timer.unref();
    this.logger.log('assignment expiry worker scheduled every 60 s');
  }
  async onModuleDestroy(): Promise<void> { this.stopping = true; if (this.timer) clearInterval(this.timer); await this.running?.catch(() => undefined); }

  async tick(): Promise<number> {
    if (this.stopping || this.running) return 0;
    this.running = this.run();
    try { return await this.running; } catch { this.logger.error('assignment expiry run failed'); return 0; } finally { this.running = undefined; }
  }
  private async run(): Promise<number> {
    const qr = this.ds.createQueryRunner(); await qr.connect();
    try {
      if ((await qr.query(`SELECT pg_try_advisory_lock(hashtext('assignment_expiry')) AS ok`))[0]?.ok !== true) return 0;
      try { return await this.svc.expireDue(50); } finally { await qr.query(`SELECT pg_advisory_unlock(hashtext('assignment_expiry'))`); }
    } finally { await qr.release(); }
  }
}
