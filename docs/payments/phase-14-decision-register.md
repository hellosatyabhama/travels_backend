# Phase 14 decision register

| ID | Decision | Status |
|---|---|---|
| P-1 | Provider abstraction + Razorpay-compatible adapter + deterministic test provider (never in production) | Implemented; **real provider unverified** |
| P-2 | Payments are off by default; unconfigured provider fails closed (`PAYMENT_PROVIDER_DISABLED`) | Implemented |
| P-3 | Amount is derived by the server from the booking obligations; clients send no amount, status or success flag | Implemented, Swagger test asserts it |
| P-4 | Booking confirmation only through `BookingConfirmationService`; reschedule fee only through `BookingChangeService.applyChange` | Implemented |
| P-5 | Evidence first: a capture is recorded before it is applied; refusals open `payment_exceptions` (never auto-closed, resolved is final) | Implemented (migration 40) |
| P-6 | Late payment after hold expiry never confirms or oversells; refunded or settled by staff | Implemented, race tested |
| P-7 | Order creation is two-step with receipt lookup after an unknown outcome; one open order per obligation (unique index) | Implemented |
| P-8 | Webhooks: raw-body HMAC for one path only, bounded body, dedupe by event id, minimal payload stored, inline processing with worker/replay retry | Implemented |
| P-9 | Refund approval needs a different person; initiation needs `refunds:process` + step-up + `Idempotency-Key`; success only from provider evidence | Implemented |
| P-10 | Refund capacity counts pending refunds; unknown outcome keeps it reserved | Implemented |
| P-11 | Cancellation refunds: one refund per capture, greedy allocation, capped by the frozen `refundable_minor` | Implemented |
| P-12 | Reconciliation reuses `reconciliation_items.match_status` (`amount_mismatch` = "disagree / needs attention") plus new `reason_code`; no enum change | Implemented (migration 40) |
| P-13 | No new permissions; mappings stay 318 | Implemented |
| P-14 | `PAYMENT_*`/`REFUND_*` 503 codes are exposed to clients (global filter allowlist) | Implemented |
| P-15 | Test-ordering: DB suite runs the pristine-seed test first via a sequencer (several suites commit fixtures) | Implemented (no assertion relaxed) |
| P-16 | Existing test modified: `integrity-review` cross-booking allocation now also accepts the earlier, clearer guard message; hardening counts +5 functions / +12 triggers | Justified, documented |

## Open business decisions (no value invented)

Payment provider choice and merchant account; whether to allow partial payments of the advance; balance due date (no deadline exists today, so a confirmed booking never blocks on the balance); payment order TTL value; refund approval thresholds (any amount needs one approver today); refund timeline messaging; whether a redeemed promotion is restored on refund (still open from Phase 13); who may handle exception cases beyond ADMIN/FINANCE/OPERATIONS read; convenience fees or gateway-fee pass-through; currency other than INR.
