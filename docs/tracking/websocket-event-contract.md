# WebSocket event contract, version 1  [Implemented]

Namespace **`/tracking`**, Socket.IO 4.8 on the existing Fastify application (`@nestjs/platform-socket.io` 12.6.3; the adapter is installed in `configure-app.ts`). Compatibility was **executed**, not assumed: `test/tracking/socket-fastify-spike.e2e-spec.ts` (5/5) established real client connections, handshake authentication, coexistence with HTTP routes and clean shutdown; `tracking-socket.e2e-spec.ts` (15/15) exercises the gateway with real `socket.io-client` connections. The channel is **read-only**: location is ingested over HTTP only, and no socket event changes any state.

Single instance only. Redis-adapter scale-out was evaluated and deliberately **not** added (single VPS); a second instance would need it plus a shared revocation signal.

## Connecting
```
io('https://<host>/tracking', { auth: { token: '<access JWT>' }, transports: ['websocket'] })
```
* The token travels in `auth.token` only. A token in the query string is refused and never read. The token is never logged.
* The gateway authenticates itself (HTTP guards do not run for sockets): signature, issuer, audience and expiry via `TokenService`; the authentication session must be live (not revoked, not expired); the account must be active; `tracking:read` must be held; staff must satisfy the MFA rule; **drivers are refused** (they have no read channel).
* Limits (all configurable): 3 sockets per user, 30 handshakes per minute per address, 5 subscriptions per socket, 10 subscribe requests per minute, incoming message ≤ 2048 bytes (larger is dropped by the transport).

Failed connections are refused with a generic `connect_error`; the reason is not disclosed.

## Envelope
Every server event is `{ "v": 1, "type": "<event>", "serverTime": "<ISO-8601>", ... }`. Unknown future versions will use a different `v`; clients ignore events whose `v` they do not know.

## Client → server (two events only)
| Event | Payload | Result |
|---|---|---|
| `subscribe` | `{ "tripId": "<uuid>" }` | `subscribed` then `snapshot`, or `error`. |
| `unsubscribe` | `{ "tripId": "<uuid>" }` | the server leaves the room; no event is needed back. |

The client never names a room. The server derives `trip:{id}` itself after authorising that trip for that user. A trip the user may not see answers exactly like a trip that does not exist (`NOT_FOUND`).

## Server → client
| Event | Payload (besides the envelope) | Meaning |
|---|---|---|
| `ready` | `maxSubscriptions`, `staleAfterSeconds` | Connection accepted. |
| `subscribed` | `tripId` | Subscription accepted. |
| `snapshot` | `tripId`, `state` (`not_started`\|`live`\|`stale`\|`unavailable`\|`ended`), `position?` | Current authorised state. Sent after subscribe and after every reconnect-and-subscribe. |
| `location` | `tripId`, `position` (`latitude`, `longitude`, `accuracyM?`, `headingDeg?`, `recordedAt`, `ageSeconds`); **staff only** also `speedMps` | A newer accepted position, sent only after the database commit. Older or equal positions are never sent. |
| `stale` | `tripId`, `staleAfterSeconds` | No newer position within the threshold. The last position must not be drawn as live. |
| `unavailable` | `tripId`, `state` (`unavailable`\|`ended`) | Sharing stopped or the tracking authority ended. Never carries a reason (a privacy-stop reason is never disclosed). |
| `subscription.revoked` | `tripId`, `reason` (`unauthenticated` = auth session revoked/ended or account inactive; `token_expired`; `access_removed` = permission, ownership or support-case right lost; `authorisation_unconfirmed` = revalidation could not run in time) | The server removed the subscription (for `unauthenticated` and `token_expired` it also disconnects the socket); no further events for that trip. |
| `error` | `code`, `message`, `tripId?` | `INVALID_REQUEST`, `NOT_FOUND`, `RATE_LIMITED`, `ALREADY_SUBSCRIBED`, `TOO_MANY_SUBSCRIPTIONS`. |

Customers receive no `speedMps`, no history, no device or driver identity. A replacement driver gets a fresh snapshot on the same subscription; the previous driver's positions are never shown for the new session.

## How authority is kept current (guarantees and limits)
1. **Per delivery, from the database:** a location is delivered only if the subscription's session matches, its `validUntil` and the token have not passed, **and a fresh database check confirms** the account, authentication session, permission and trip relationship (owner / dispatcher scope / SUPPORT case) for that subscriber; the in-memory state is re-checked synchronously after the answer. Failure revokes the subscription (`access_removed` / `unauthenticated`) and sends nothing. Details and cost: `tracking-authorization.md`.
2. **Event-driven revocation:** `fn_end_tracking_sessions` issues `pg_notify('tracking_session_ended', …)` (no coordinates). PostgreSQL delivers it **only when the transaction commits**; the listener updates the in-memory state synchronously, so no event queued before the notification is delivered after it. Node runs handlers one at a time.
3. **Timer revalidation:** every `TRACKING_SOCKET_REVALIDATE_SECONDS` (default 30) each subscription is re-authorised against the database (session still live, permission, ownership, support case still eligible). Each success sets `validUntil` to now + 2 × interval, so **if revalidation cannot run, the subscription fails closed** and is revoked as `authorisation_unconfirmed`.
4. **Bounds:** a lost NOTIFY (listener reconnecting) is covered by 3; loss of a case-based or permission-based right takes effect at the next location (delivery check) and, for a quiet trip, within one interval (≤ 30 s by default; ≤ 60 s worst case before fail-closed). Auth-session revocation and token expiry are checked by the same timer (token expiry also at delivery).
5. **What cannot be recalled:** a message already written to the network before revocation cannot be unsent. The guarantee is that nothing is *sent* after the server learned of the revocation, and at worst the delay above.

## Client behaviour
* On `subscription.revoked`, `unavailable` (ended) or `error`: stop drawing the position, do not resubscribe automatically; fetch the HTTP snapshot if the screen is still open.
* On disconnect: reconnect with a **fresh token**, subscribe again, use the new `snapshot`. Nothing is replayed; room membership is never restored without re-authorisation.
* On `stale`: show "location out of date", not a live marker.
