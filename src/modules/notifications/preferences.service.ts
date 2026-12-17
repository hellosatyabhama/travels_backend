import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { PURPOSES } from './core/registry';
import { CHANNELS, Channel } from './core/types';

export const PREFERENCE_CATEGORIES = [...new Set(Object.values(PURPOSES).map((p) => p.category))].sort();
/** Categories whose in-app notifications are security/safety classified and therefore cannot be switched off. */
const MANDATORY_IN_APP = new Set(Object.values(PURPOSES).filter((p) => p.classification === 'security' || p.classification === 'safety').map((p) => p.category));

export interface PreferenceItem { category: string; channel: Channel; enabled: boolean | null; locked: boolean }

@Injectable()
export class PreferencesService {
  constructor(private readonly ds: DataSource) {}

  /** `enabled: null` = no explicit choice (the platform default applies: in-app on, every external channel off until the user opts in). */
  async get(userId: string): Promise<{ items: PreferenceItem[]; categories: string[]; channels: readonly Channel[] }> {
    const rows = await this.ds.query(`SELECT event_category, channel, is_enabled FROM notification_preferences WHERE user_id = $1`, [userId]);
    const m = new Map<string, boolean>(rows.map((r: any) => [`${r.event_category}|${r.channel}`, r.is_enabled]));
    const items: PreferenceItem[] = [];
    for (const category of ['*', ...PREFERENCE_CATEGORIES]) for (const channel of CHANNELS) {
      if (category === '*' && channel === 'in_app') continue;
      items.push({ category, channel, enabled: m.get(`${category}|${channel}`) ?? null, locked: channel === 'in_app' && MANDATORY_IN_APP.has(category) });
    }
    return { items, categories: ['*', ...PREFERENCE_CATEGORIES], channels: CHANNELS };
  }

  async update(userId: string, changes: { category: string; channel: Channel; enabled: boolean }[]): Promise<ReturnType<PreferencesService['get']>> {
    for (const c of changes) {
      if (c.category !== '*' && !PREFERENCE_CATEGORIES.includes(c.category)) throw new UnprocessableEntityException({ message: `PREFERENCE_CATEGORY_UNKNOWN: ${c.category}`, code: 'PREFERENCE_CATEGORY_UNKNOWN' });
      if (c.channel === 'in_app' && c.category === '*') throw new UnprocessableEntityException({ message: 'PREFERENCE_NOT_SUPPORTED: in-app has no channel-wide switch', code: 'PREFERENCE_NOT_SUPPORTED' });
      if (c.channel === 'in_app' && !c.enabled && MANDATORY_IN_APP.has(c.category)) throw new UnprocessableEntityException({ message: 'PREFERENCE_LOCKED: security and safety notices cannot be switched off in the app', code: 'PREFERENCE_LOCKED' });
    }
    await this.ds.transaction(async (m) => {
      for (const c of changes) {
        await m.query(
          `INSERT INTO notification_preferences (user_id, event_category, channel, is_enabled) VALUES ($1,$2,$3,$4)
           ON CONFLICT (user_id, event_category, channel) DO UPDATE SET is_enabled = EXCLUDED.is_enabled`, [userId, c.category, c.channel, c.enabled]);
      }
      if (changes.length) {
        await m.query(
          `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, after_values) VALUES ($1, 'notification.preferences.updated', 'user', $2, $3::jsonb)`,
          [userId, userId, JSON.stringify({ changes: changes.map((c) => ({ category: c.category, channel: c.channel, enabled: c.enabled })) })]);
      }
    });
    return this.get(userId);
  }
}
