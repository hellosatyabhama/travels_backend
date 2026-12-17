import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue, Worker } from 'bullmq';
import { QueueNames } from '../../../jobs/queues/queue-names';
import { EXTERNAL_CHANNELS, ExternalChannel } from '../core/types';
import { NotificationsConfig } from '../notifications.config';
import { DeliveryService } from './delivery.service';

export const CHANNEL_QUEUE: Record<ExternalChannel, string> = {
  push: QueueNames.NOTIFICATIONS_PUSH, email: QueueNames.NOTIFICATIONS_EMAIL, sms: QueueNames.NOTIFICATIONS_SMS, whatsapp: QueueNames.NOTIFICATIONS_WHATSAPP,
};

/**
 * BullMQ is the TRANSPORT, never the record. A job carries only the notification id; the row in PostgreSQL carries everything else and decides whether the
 * job still has work to do (DeliveryService.deliver claims the row atomically, so a duplicate, stale or replayed job does nothing). If publication fails
 * (Redis down) the row stays `pending` and the recovery sweep publishes it later.
 */
@Injectable()
export class DeliveryQueue implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(DeliveryQueue.name);
  private readonly queues: Record<ExternalChannel, Queue>;
  private readonly workers: Worker[] = [];

  constructor(
    @InjectQueue(QueueNames.NOTIFICATIONS_PUSH) push: Queue, @InjectQueue(QueueNames.NOTIFICATIONS_EMAIL) email: Queue,
    @InjectQueue(QueueNames.NOTIFICATIONS_SMS) sms: Queue, @InjectQueue(QueueNames.NOTIFICATIONS_WHATSAPP) whatsapp: Queue,
    private readonly cfg: NotificationsConfig, private readonly config: ConfigService, private readonly delivery: DeliveryService,
  ) { this.queues = { push, email, sms, whatsapp }; }

  onModuleInit(): void {
    for (const ch of EXTERNAL_CHANNELS) {
      if (!this.cfg.workerEnabled(ch)) continue;
      const w = new Worker<{ notificationId: string }>(CHANNEL_QUEUE[ch], async (job) => {
        const r = await this.delivery.deliver(job.data.notificationId, ch);
        if (r.state === 'retry') await this.enqueue(job.data.notificationId, ch, r.attempt, r.delayMs); // best effort: the row (retry_scheduled + next_attempt_at) is what recovery uses
      }, {
        prefix: this.config.get<string>('QUEUE_PREFIX', 'sb-travels'),
        concurrency: this.cfg.workerConcurrency,
        lockDuration: Math.max(30_000, (this.cfg.providerTimeoutMs + 15_000)),
        connection: { host: this.config.getOrThrow<string>('REDIS_HOST'), port: this.config.get<number>('REDIS_PORT', 6380), maxRetriesPerRequest: null },
      });
      w.on('error', () => this.log.error(`notification ${ch} worker error`));
      w.on('failed', (job) => this.log.error(`notification ${ch} job failed id=${job?.id}`)); // never log the reason: it may contain provider text
      this.workers.push(w);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all(this.workers.map((w) => w.close().catch(() => undefined)));
    await Promise.all(Object.values(this.queues).map((q) => q.close().catch(() => undefined)));
  }

  /** Best effort: true when the job is in Redis. The job id embeds the attempt number so a re-queue for a NEW attempt is distinct while a duplicate of the same attempt collapses. */
  async enqueue(notificationId: string, channel: ExternalChannel, attempt: number, delayMs = 0): Promise<boolean> {
    try {
      await this.queues[channel].add('deliver', { notificationId }, {
        jobId: `n_${notificationId}_a${attempt}`, delay: Math.max(0, Math.round(delayMs)), attempts: 1,
        removeOnComplete: { age: 3600, count: 1000 }, removeOnFail: { age: 86400, count: 1000 },
      });
      return true;
    } catch {
      this.log.warn(`notification ${channel} enqueue failed (row stays pending for recovery)`);
      return false;
    }
  }

  /** counts for the admin summary; bounded and tolerant of Redis being down */
  async counts(): Promise<Record<string, Record<string, number> | null>> {
    const out: Record<string, Record<string, number> | null> = {};
    for (const ch of EXTERNAL_CHANNELS) {
      try { out[ch] = (await this.queues[ch].getJobCounts('waiting', 'active', 'delayed', 'failed')) as Record<string, number>; } catch { out[ch] = null; }
    }
    return out;
  }
}
