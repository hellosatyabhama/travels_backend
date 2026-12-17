import { Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { NotificationBus } from './realtime.bus';
import { returnedRows } from '../auth/crypto/db-rows';

export interface InboxItem { id: string; category: string; title: string | null; message: string; read: boolean; createdAt: string; readAt: string | null; action: { screen: string; id: string | null } | null }
const row = (r: any): InboxItem => ({
  id: r.id, category: r.category ?? 'general', title: r.title, message: r.body, read: !!r.read_at,
  createdAt: new Date(r.created_at).toISOString(), readAt: r.read_at ? new Date(r.read_at).toISOString() : null, action: r.data?.action ?? null,
});
const COLS = `id, category, title, body, read_at, created_at, data`;

/**
 * The in-app inbox. Every statement is scoped by `user_id = <authenticated user>` AND `channel = 'in_app'` AND `managed`, so there is no query path that can
 * return another account's row or an e-mail/push/authentication row. Responses carry only the fields below: no template, provider, attempt, dedupe or outbox data.
 */
@Injectable()
export class InboxService {
  constructor(private readonly ds: DataSource, private readonly bus: NotificationBus) {}

  async list(userId: string, q: { page: number; limit: number; category?: string; unread?: boolean }) {
    const w = [`user_id = $1`, `channel = 'in_app'`, `managed`];
    const p: unknown[] = [userId];
    if (q.category) { p.push(q.category); w.push(`category = $${p.length}`); }
    if (q.unread === true) w.push(`read_at IS NULL`); else if (q.unread === false) w.push(`read_at IS NOT NULL`);
    const where = w.join(' AND ');
    const total = Number((await this.ds.query(`SELECT count(*) AS n FROM notifications WHERE ${where}`, p))[0].n);
    const rows = await this.ds.query(`SELECT ${COLS} FROM notifications WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT ${q.limit} OFFSET ${(q.page - 1) * q.limit}`, p);
    return { total, items: rows.map(row) };
  }

  async unreadCount(userId: string): Promise<number> {
    return Number((await this.ds.query(`SELECT count(*) AS n FROM notifications WHERE user_id = $1 AND channel = 'in_app' AND managed AND read_at IS NULL`, [userId]))[0].n);
  }

  async get(userId: string, id: string): Promise<InboxItem> {
    const r = (await this.ds.query(`SELECT ${COLS} FROM notifications WHERE id = $1 AND user_id = $2 AND channel = 'in_app' AND managed`, [id, userId]))[0];
    if (!r) throw new NotFoundException({ message: 'NOTIFICATION_NOT_FOUND: notification not found', code: 'NOTIFICATION_NOT_FOUND' }); // someone else's id answers the same
    return row(r);
  }

  /** Idempotent: the first call sets read_at; later calls change nothing and return the stored state. Concurrent calls are serialised by the row update. */
  async markRead(userId: string, id: string): Promise<InboxItem> {
    const upd = returnedRows(await this.ds.query(
      `UPDATE notifications SET read_at = now() WHERE id = $1 AND user_id = $2 AND channel = 'in_app' AND managed AND read_at IS NULL RETURNING id`, [id, userId]));
    const changed = upd.length > 0;
    const item = await this.get(userId, id);
    if (changed) {
      await this.ds.query(`INSERT INTO notification_events (notification_id, event_type) VALUES ($1, 'read')`, [id]);
      this.bus.emit({ type: 'read', userId, id });
    }
    return item;
  }

  /**
   * Marks everything that is unread AND already committed when the statement starts. A notification committed after that instant stays unread (it is new to the
   * user and must not be silently swallowed); the count returned is exactly what this call changed. Safe to repeat and to run concurrently.
   */
  async markAllRead(userId: string): Promise<{ marked: number }> {
    const ids = returnedRows<{ id: string }>(await this.ds.query(
      `UPDATE notifications SET read_at = now() WHERE user_id = $1 AND channel = 'in_app' AND managed AND read_at IS NULL RETURNING id`, [userId]));
    if (ids.length) {
      await this.ds.query(`INSERT INTO notification_events (notification_id, event_type) SELECT x, 'read' FROM unnest($1::uuid[]) AS x`, [ids.map((r) => r.id)]);
      this.bus.emit({ type: 'read-all', userId });
    }
    return { marked: ids.length };
  }
}
