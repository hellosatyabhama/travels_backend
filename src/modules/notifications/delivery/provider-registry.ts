import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NotificationsConfig } from '../notifications.config';
import { EXTERNAL_CHANNELS, ExternalChannel } from '../core/types';
import type { ChannelProvider, ProviderStatus } from './provider.contract';
import { DisabledProvider, MockProvider } from './providers';
import { SmtpEmailProvider } from './smtp-email.provider';

/**
 * Resolves the provider of each external channel from NOTIFICATION_<CHANNEL>_PROVIDER. Default is 'none' (disabled). There is deliberately no real push, SMS
 * or WhatsApp adapter: no provider has been approved and no credentials exist (decisions D-NOTIF-01..06). Live adapters implement ChannelProvider and are
 * added here, behind their own value of the env variable, once approved.
 */
@Injectable()
export class ProviderRegistry {
  private readonly providers = new Map<ExternalChannel, ChannelProvider>();

  constructor(cfg: NotificationsConfig, config: ConfigService) {
    for (const ch of EXTERNAL_CHANNELS) {
      const kind = cfg.provider(ch);
      if (kind === 'mock') this.providers.set(ch, new MockProvider(ch));
      else if (kind === 'smtp' && ch === 'email') this.providers.set(ch, new SmtpEmailProvider(config));
      else this.providers.set(ch, new DisabledProvider(ch));
    }
  }

  get(channel: ExternalChannel): ChannelProvider { return this.providers.get(channel)!; }
  enabled(channel: ExternalChannel): boolean { return this.get(channel).status().enabled; }
  statuses(): ProviderStatus[] { return EXTERNAL_CHANNELS.map((c) => this.get(c).status()); }
  /** tests only: the mock instance of a channel */
  mock(channel: ExternalChannel): MockProvider | null { const p = this.get(channel); return p instanceof MockProvider ? p : null; }
}
