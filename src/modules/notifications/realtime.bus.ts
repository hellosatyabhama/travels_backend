import { Injectable } from '@nestjs/common';
import { EventEmitter } from 'node:events';

export type InboxSignal =
  | { type: 'created'; userId: string; id: string; category: string; createdAt: string }
  | { type: 'read'; userId: string; id: string }
  | { type: 'read-all'; userId: string };

/**
 * In-process fan-out from the inbox/orchestrator to the WebSocket gateway. Signals are emitted ONLY after the database transaction committed and carry no
 * message text. Delivery is best-effort; the inbox API is the source of truth. This bus is per process: with several API instances a signal reaches only
 * the sockets of the instance that produced it (multi-instance delivery is NOT implemented; see docs/notifications/notification-websocket-contract.md).
 */
@Injectable()
export class NotificationBus {
  private readonly ee = new EventEmitter();
  constructor() { this.ee.setMaxListeners(20); }
  emit(s: InboxSignal): void { try { this.ee.emit('signal', s); } catch { /* a listener failure must never affect the caller */ } }
  on(fn: (s: InboxSignal) => void): () => void { this.ee.on('signal', fn); return () => this.ee.off('signal', fn); }
}
