# Phase 17 decision register

Nothing below was decided or approved by this phase. Until decided, the implemented behaviour is the safe/disabled one. "Test" refers to `phase-17-deferred-test-scenarios.md`.

| ID | Decision / business requirement | Current behaviour | Owner | Impact | Activation prerequisite | Deferred test |
|---|---|---|---|---|---|---|
| D-NOTIF-01 | Push provider selection and Firebase project | no adapter; `none`/`mock` only | Product + platform | no real push | approval, project, SDK dependency | DT-01, DT-02 |
| D-NOTIF-02 | APNs credentials (via Firebase) | none | Platform | no iOS push | Apple key + Firebase config | DT-02, DT-03 |
| D-NOTIF-03 | SMS provider selection | no adapter | Product | no SMS | approval + contract | DT-05 |
| D-NOTIF-04 | India DLT entity, sender ids, template ids | none; nothing configurable | Legal/Business | SMS unlawful without it | DLT registration | DT-06 |
| D-NOTIF-05 | WhatsApp provider and Business account | no adapter | Product | no WhatsApp | account approval | DT-07 |
| D-NOTIF-06 | Approved WhatsApp templates per language | none | Business | free-form is forbidden | Meta template approval | DT-07, DT-08 |
| D-NOTIF-07 | Mandatory communication categories (may transactional/safety bypass an opt-out?) | none bypass; opt-in required for every external send | Legal | legal basis | written policy | DT-18 |
| D-NOTIF-08 | Marketing consent policy and channel opt-out rules | marketing always denied; opt-out denies all externals | Legal | consent | approved wording + records | DT-18 |
| D-NOTIF-09 | Device-token retention/expiry | none; revoked rows kept | Legal/Platform | storage, privacy | retention policy | DT-16 |
| D-NOTIF-10 | Notification and delivery-attempt retention | none; no purge | Legal | growth | retention policy | DT-15, DT-16 |
| D-NOTIF-11 | Reminder schedules (e.g. before pickup) | no reminder worker; `booking.reminder` template cannot be authored | Operations | no reminders | timings approved | DT-12 |
| D-NOTIF-12 | Fleet-partner contact and status notices | not registered (no contact user) | Operations | none | contact model | DT-23 |
| D-NOTIF-13 | Which roles may retry/publish/manage | read: SUPER_ADMIN, ADMIN, OPERATIONS, SUPPORT; publish/retry: SUPER_ADMIN, ADMIN | Operations/Security | least privilege | role review | DT-24 |
| D-NOTIF-14 | Safety escalation recipients, SLAs, emergency-contact authority | only the reporter gets "resolved"; no staff alert; no emergency-service claim | Safety owner | life-safety | approved policy | DT-21 |
| D-NOTIF-15 | Tracking privacy/unavailable notices | none | Privacy owner | driver privacy | wording + recipients | DT-22 |
| D-NOTIF-16 | Multi-instance policy for sockets/workers | single instance socket bus; workers safe to run in parallel | Platform | scale | shared bus + load test | DT-13, DT-14 |
| D-NOTIF-17 | Quiet hours and frequency limits | none | Product | disturbance | policy | DT-19 |
| D-NOTIF-18 | Template wording and translations | none shipped; fail closed | Business/Legal | no messages until published | approved copy | DT-20 |
| D-NOTIF-19 | Production SMTP credentials and sender domain | none | Platform | no email | credentials + DNS | DT-04 |
| D-NOTIF-20 | Manual retry authority for `delivery_unknown` (duplicate risk) | allowed with acknowledgement, bounded | Operations | duplicate message | policy | DT-17 |
| D-NOTIF-21 | Events created after first activation while the orchestrator was stopped: notify late (current) or skip the gap | notify on resume (idempotent) | Product/Operations | late or surprising messages | explicit approval; operator raises `activated_at` to skip | DT-31 |
