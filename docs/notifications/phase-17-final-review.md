# Phase 17 final review

**Status: PASS WITH DEFERRED ITEMS (development).** Production readiness: **not ready to enable** — by design every external channel is off, and several business decisions are open. The platform is safe to deploy with everything disabled.

## Acceptance criteria

| Criterion | Met | Evidence |
|---|---|---|
| Existing architecture audited, requirements mapped | yes | `phase-17-existing-architecture-audit.md` (requirement documents named in the brief are not in the repository — reported) |
| Central orchestration, durable persistence | yes | orchestrator + ledger, `orchestration-delivery.e2e-spec.ts` |
| Duplicate events create no duplicate notifications | yes | dedupe key + ledger; negative control |
| In-app inbox, ownership, read-state consistency | yes | `api.e2e-spec.ts` (4 account types, concurrency) |
| Device registration and ownership, account switching | yes | `api.e2e-spec.ts`, DB constraints; negative control |
| Safe template rendering | yes | unit + API preview tests |
| Preferences and consent enforced (and re-checked before send) | yes | unit + e2e; negative control |
| Provider abstractions; unconfigured providers fail closed; workers off by default | yes | contract, none/mock; email via SMTP implemented but unexercised live |
| Queue recovery, bounded retries | yes | real-Redis suite |
| Admin operations authorised and audited | yes | RBAC tests, audit assertions, negative control |
| Migration validated; seed idempotent; historical migrations unchanged | yes | upgrade spec; lock file |
| Existing Phase 1–16 functionality preserved | yes, with the caveat in test results §4 | targeted regression |
| Build, schema generation, Swagger | yes | build, `db:generate:check`, 316/388 |
| No credentials/sensitive payloads exposed | yes | design + scan |
| No real external notification, no production access, no commit/push/deploy | yes | — |

## Honest limitations

1. **No live provider exists** for push, SMS or WhatsApp; email has an SMTP adapter that has never talked to a server. `delivered` is therefore never reached by external channels.
2. **No wording is shipped**: until approved templates are published, no notification is created (fail closed). That is a business input, not a defect.
3. A completely re-run `test:db` suite and a full serial re-run of every historical e2e suite were not performed after the last fixes (Phase 20 scope); targeted reruns are listed in `phase-17-test-results.md`.
4. WebSocket delivery is single-instance only.
5. The P0 booking inventory concurrency deadlock is **unresolved** and unrelated to this phase; it did not appear in this run.
6. Migration 44 revokes existing active plaintext device tokens; devices must register again.
7. The brief's absolute table counts could not be reproduced with the repository's own method; the verified delta is +1 table.

## Next required actions

Review the diff; decide the open items in `phase-17-decision-register.md`; approve provider(s) and wording; then commit (not done), and run the deployment runbook in a controlled window with everything disabled before enabling any channel.
