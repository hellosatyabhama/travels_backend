# In-app notifications and the `/notifications` WebSocket namespace

## 1. In-app inbox (HTTP)

Available to every authenticated account type (customer, driver, fleet partner, staff). No permission is required and none is granted by role: every statement is scoped by `user_id = <authenticated user>`, `channel = 'in_app'` and `managed`, so there is no query path to another user's row. Another user's id returns **404** (indistinguishable from a missing one).

| Operation | Notes |
|---|---|
| `GET /notifications` | `page`, `limit` (≤100, default 20), `category`, `unread=true|false`; ordered `created_at DESC, id DESC` (stable); unknown parameters (including any `userId`) → 400 |
| `GET /notifications/unread-count` | `{ unread }`, served by the partial unread index |
| `GET /notifications/:id` | own only |
| `POST /notifications/:id/read` | idempotent: `read_at` set once (database-enforced), exactly one `read` event row, repeat returns the original `readAt` |
| `POST /notifications/read-all` | `{ marked, unread }`; marks only rows that are unread **when the statement runs**, so a notification created concurrently stays unread and is counted, never lost; repeat returns `marked: 0` |

Response fields: `id, category, title, message, read, createdAt, readAt, action{screen,id}`. Never exposed: dedupe key, outbox id, template, attempts, provider data, classification, user id. `action.screen` is from a fixed allow-list (`booking, trip, assignment, ticket, safety, document, account`); there are no URLs.

## 2. WebSocket contract

Namespace `/notifications` (Socket.IO v4, websocket transport). Enabled by `NOTIFICATION_SOCKET_ENABLED` (default **false**; when off every connection is refused with `NOTIFICATIONS_DISABLED`). **Single instance only**: the realtime bus is in process; multi-instance fan-out is not implemented and is not claimed (D-NOTIF-16).

* **Authentication:** `auth: { token: '<access token>' }` in the handshake only (a token in the query string is ignored → refused). Same verifier, account-status and session checks as HTTP; identity comes only from the verified token. Failure → connection refused with message `UNAUTHORISED`.
* **Limits:** `NOTIFICATION_SOCKET_MAX_CONNECTIONS_PER_USER` (default 5) → `TOO_MANY_CONNECTIONS`.
* **Revalidation:** every `NOTIFICATION_SOCKET_REVALIDATE_SECONDS` the session and account are re-checked; revoked session or suspended account → the socket is disconnected and the next handshake is refused.
* **Rooms:** a connection is joined to its own user room by the server. The namespace defines **no client-to-server events**; `subscribe`/`join` attempts are ignored, so a client cannot enter another account's room.
* **Server → client events** (all carry `v: 1`, `type`, `serverTime`; **never** message text):

| Event | Payload |
|---|---|
| `ready` | `unread` |
| `notification.created` | `id, category, createdAt` |
| `notification.read` | `id` |
| `notification.read-all` | — |
| `notification.unread-count` | `unread` |

* **After commit only:** signals are emitted after the creating or reading transaction has committed; a rolled-back event emits nothing. Delivery is best effort. **Reconnect recovery is the inbox:** `ready.unread` plus `GET /notifications`; nothing is replayed.
* The existing tracking namespace is untouched.
