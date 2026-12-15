# Pickup verification security (Phase 15.6)

The customer reads a 6-digit code to the driver at pickup; the driver types it to start the trip.

| Property | How |
|---|---|
| Cryptographically derived | `HMAC-SHA256(PICKUP_OTP_KEY, "otp|tripId|generation")`, first 32 bits mod 10^6, zero-padded |
| Not stored | The trip row holds only a **verifier** `HMAC-SHA256(key, "verify|tripId|generation|code")` (64 hex characters, `ck_trips_start_pin_hash_fmt`). The customer endpoint re-derives the code on demand. A database dump alone reveals no code |
| Keyed | `PICKUP_OTP_KEY`, at least 32 characters, dedicated: never the JWT, MFA or encryption key. Unset or short: pickup codes cannot be issued (`409 PICKUP_VERIFICATION_NOT_CONFIGURED`): fail closed |
| Bound | to one trip and one generation. A code of another trip, or an older generation, never verifies |
| Expiring | `pin_expires_at` = issue time + `PICKUP_OTP_TTL_MINUTES` (default 60, pending business confirmation, DX-04) |
| Attempt-limited | `pin_attempts` counted per code; at `PICKUP_OTP_MAX_ATTEMPTS` (default 5) the trip refuses even the right code (`PICKUP_CODE_LOCKED`). A wrong attempt is committed in its own transaction so it survives the error response |
| Rate-limited | start: 10 per minute per caller; customer code: 20 per minute; refresh: 5 per minute |
| Single use | a successful start clears the verifier and sets `pin_verified_at`; there is nothing left to replay. Repeating a successful start returns the trip |
| Constant-time | `timingSafeEqual` on the verifiers |
| Visibility | The booking's own customer reads it (`GET /trips/booking/{id}/pickup-code`). The driver, dispatchers, support and operations **never** see it: admin and driver trip views show only `active`, expiry, attempts and `verifiedAt` |
| Not leaked | never in logs, audit values, outbox events, errors or Swagger examples (tests assert this) |
| No bypass | there is no endpoint that starts a trip without the code. The only staff power is **re-issue** (`trips:manage` + recent authentication + reason, audited), which creates a new generation and resets the attempts. Any real override would need an approved operational policy (DX-05) |
| Refresh | only the booking's customer, only when the code has expired; `409 PICKUP_CODE_STILL_VALID` otherwise |

## Residual risks

* A 6-digit code has 10^6 values; the attempt limit (5) and rate limits bound brute force to roughly 5 guesses per issue. Re-issue by staff resets the counter, so re-issue is audited and permission-gated.
* Anyone who sees the customer's screen sees the code. That is inherent to the design; the code is only useful to the assigned driver at an arrived trip.
* There is no SMS or WhatsApp delivery; the customer app shows the code. Delivery channels belong to Phase 17.
