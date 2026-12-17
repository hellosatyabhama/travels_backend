import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import type { Channel, Classification } from './core/types';
import type { EligibilityFacts } from './core/eligibility';
import { NotificationsConfig } from './notifications.config';
import { ProviderRegistry } from './delivery/provider-registry';

export interface RecipientFacts extends Omit<EligibilityFacts, 'channel' | 'classification' | 'categoryPreference' | 'channelWidePreference'> {
  language: string;
  email: string | null;
  mobile: string | null;
  prefs: Map<string, boolean>; // `${category}|${channel}` -> enabled
}

/** Loads the CURRENT facts the eligibility rules need. Always read fresh (never cached) because a stale opt-out is a compliance defect. */
@Injectable()
export class NotificationFacts {
  constructor(private readonly ds: DataSource, private readonly cfg: NotificationsConfig, private readonly providers: ProviderRegistry) {}

  async load(userId: string, m: EntityManager | DataSource = this.ds): Promise<RecipientFacts | null> {
    const u = (await m.query(
      `SELECT status, deleted_at, email::text AS email, email_verified_at, mobile_e164, mobile_verified_at, preferred_language,
              (SELECT count(*)::int FROM device_tokens d JOIN user_sessions s ON s.id = d.auth_session_id AND s.user_id = d.user_id
                WHERE d.user_id = users.id AND d.revoked_at IS NULL AND s.revoked_at IS NULL AND s.expires_at > now()) AS devices
         FROM users WHERE id = $1`, [userId]))[0];
    if (!u) return null;
    const rows = await m.query(`SELECT event_category, channel, is_enabled FROM notification_preferences WHERE user_id = $1`, [userId]);
    return {
      userActive: u.status === 'active' && !u.deleted_at,
      providerEnabled: false, // filled per channel by facts()
      emailVerified: !!u.email_verified_at && !!u.email,
      mobileVerified: !!u.mobile_verified_at && !!u.mobile_e164,
      eligibleDevices: u.devices,
      externalDefaultAllow: this.cfg.externalDefaultAllow,
      language: u.preferred_language || 'en',
      email: u.email_verified_at ? u.email : null,
      mobile: u.mobile_verified_at ? u.mobile_e164 : null,
      prefs: new Map(rows.map((r: { event_category: string; channel: string; is_enabled: boolean }) => [`${r.event_category}|${r.channel}`, r.is_enabled])),
    };
  }

  facts(r: RecipientFacts, channel: Channel, classification: Classification, category: string): EligibilityFacts {
    return {
      ...r, channel, classification,
      providerEnabled: channel === 'in_app' ? true : this.providers.enabled(channel),
      categoryPreference: r.prefs.get(`${category}|${channel}`),
      channelWidePreference: r.prefs.get(`*|${channel}`),
    };
  }
}
