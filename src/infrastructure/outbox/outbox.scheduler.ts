import {
  Injectable,
  OnModuleDestroy,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import { OutboxDispatcher } from './outbox-dispatcher.service';

@Injectable()
export class OutboxScheduler implements OnModuleDestroy {
  private readonly logger = new Logger(OutboxScheduler.name);
  private stopping = false;
  private running?: Promise<void>;

  constructor(
    private readonly dispatcher: OutboxDispatcher,
    private readonly config: ConfigService,
  ) {}

  @Interval(5000)
  async tick(): Promise<void> {
    if (
      this.stopping ||
      this.running ||
      !this.config.get<boolean>('OUTBOX_DISPATCH_ENABLED', false)
    ) {
      return;
    }

    this.running = this.dispatchBatch();

    try {
      await this.running;
    } finally {
      this.running = undefined;
    }
  }

  private async dispatchBatch(): Promise<void> {
    try {
      for (let i = 0; i < 20 && !this.stopping; i++) {
        if (!(await this.dispatcher.dispatchOne())) {
          break;
        }
      }
    } catch {
      this.logger.error('Outbox dispatch failed');
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    await this.running;
  }
}