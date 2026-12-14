# Phase 13 integration boundaries

Phase 12 produces **priced, immutable, expiring quotations**. It creates no booking, hold, allocation, redemption, payment, assignment or trip. Phase 13 (bookings and inventory) must consume the outputs below.

## What Phase 13 receives

| Output | Where | Contract |
|---|---|---|
| Quotation id | `quotes.id` | The only input a booking needs besides customer intent |
| Customer ownership | `quotes.user_id` | Booking creation must verify `quote.user_id = authenticated customer`; a mismatch is a `404`, as in Phase 12 |
| Expiry | `quotes.expires_at`, `status` | Expired = effective status `expired` (computed on read; the row is never rewritten). A booking against an expired quote must be refused |
| Pricing snapshot | `quote_fare_components`, `subtotal/discount/tax/total/amount_due_now_minor`, `price_hash` | Copy, never recompute. `price_hash` = SHA-256 of the stable snapshot; verify before copying |
| Selected service type / area / category / package / route | `quotes.*_id` | Immutable (trigger `trg_quotes_immutable`) |
| Journey | `quote_stops`, `quote_items`, `pickup_at`, `estimated_end_at`, `passenger_count`, luggage | Booking inherits these; changing them means a new quotation |
| Tariff and policy versions | `tariff_version_id`, `cancellation_policy_version_id` | Frozen references; cancellation terms for the booking are these versions |
| Promotion | `quotes.promotion_id`, discount lines | **Not redeemed.** Phase 13 must reserve/consume the redemption (`promotion_redemptions`) transactionally and re-check limits and window at that moment |

## What Phase 13 must do again at booking time (final D-41 enforcement)

1. **Revalidate commercial offerability** of the quotation's category, service type, service area, route and package *now* (active, `operating_eligibility = 'eligible'`, not `compliance_pending`). The quote-time check is not sufficient: a category may have been deactivated since.
   Existing confirmed bookings are **never** cancelled by catalogue changes — only *new* bookings are refused.
2. **Check inventory** (the whole-vehicle, chauffeur-driven model): an eligible vehicle and driver for the window, honouring Phase 11 assignment eligibility (partner status D-19, vehicle compliance, driver eligibility, licence compatibility, availability and maintenance blocks, cross-partner restrictions). Phase 12 never claims availability (`availabilityGuaranteed: false`).
3. **Revalidate the promotion** (status, window, total and per-user limits) and consume it atomically with the booking.
4. **Re-verify the tariff is still the one quoted** only for audit purposes — the price is the snapshot's; do **not** re-price.
5. Take locks in the documented order and *after* the Phase 12 order (`docs/commercial/commercial-architecture.md` §11; `docs/fleet/lock-order.md`), to avoid deadlocks with administrative writes.
6. Create no booking until the above pass in **one transaction** with the booking row; use the existing idempotency infrastructure (`Idempotency-Key`) so a retried request cannot double-book.
7. Define the advance-payment rule that replaces `amount_due_now = total` (decision C-7) — with Phase 14.

## Explicitly not done in Phase 12

No booking hold, no vehicle or driver allocation, no booking confirmation, no permanent promotion redemption, no payment initiation, no driver assignment, no trip management, no search-session persistence.

## Open dependencies for Phase 13

* **Cancellation policy administration**: quotations require exactly one published cancellation policy version, and no admin API exists to publish one. Phase 13 (or a policy batch immediately before it) must provide it, or the business must publish it by an approved procedure.
* Tax mode and quotation validity must be configured in the environment for any quotation to exist.
* Search-session persistence (`search_requests`) is deferred; add only if analytics or abuse control need it.
* `tariff_rules` / `surcharge_rules` are unevaluated; peak/slab pricing needs a separate approved batch.
