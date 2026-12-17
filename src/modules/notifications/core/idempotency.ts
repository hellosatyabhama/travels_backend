import type { Channel } from './types';

/**
 * One logical notification = (source event, purpose, recipient, channel). The template VERSION is deliberately not part of the key: re-publishing a
 * template must never make the same business event notify again. Stored in notifications.dedupe_key (unique) so concurrent workers and replays
 * collapse in the database. Max 200 chars (column length): UUIDs + short names fit with room to spare.
 */
export function dedupeKey(parts: { outboxEventId: string; purpose: string; userId: string; channel: Channel }): string {
  const k = `n1:${parts.outboxEventId}:${parts.purpose}:${parts.userId}:${parts.channel}`;
  if (k.length > 200) throw new Error('dedupe key too long');
  return k;
}
