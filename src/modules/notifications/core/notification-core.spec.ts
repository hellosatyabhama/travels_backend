import { EVENT_RULES, PURPOSES, registeredEventTypes, rulesFor } from './registry';
import { allowedVariables, render, sampleVariables, TemplateError, validateTemplate } from './renderer';
import { evaluateEligibility, EligibilityFacts } from './eligibility';
import { dedupeKey } from './idempotency';
import { backoffMs, classifySmtpError, dispose } from '../delivery/retry-policy';
import { DisabledProvider, MockProvider } from '../delivery/providers';
import { NOTIFICATION_TEMPLATES } from '../../../database/seeds/data/reference.data';

const def = PURPOSES['booking.confirmed'];
const tpl = { subject: 'Booking {{bookingNumber}} confirmed', body: 'Your booking {{bookingNumber}} is confirmed.' };

describe('event registry', () => {
  it('maps every rule to a known purpose and keeps support updates mutually exclusive', () => {
    for (const r of EVENT_RULES) expect(PURPOSES[r.purpose]).toBeDefined();
    const [a, b] = rulesFor('support.ticket_updated');
    expect(a.when!({ by: 'staff' })).toBe(true); expect(b.when!({ by: 'staff' })).toBe(false);
    expect(a.when!({ by: 'requester' })).toBe(false); expect(b.when!({ by: 'requester' })).toBe(true);
  });
  it('registers only events with a real producer and never an authentication event', () => {
    expect(registeredEventTypes().filter((t) => t.startsWith('auth.'))).toEqual([]);
    expect(registeredEventTypes()).toEqual(expect.arrayContaining(['booking.confirmed', 'payment.captured', 'assignment.created', 'safety.incident_resolved']));
  });
  it('has a seeded template definition for every purpose and channel it declares', () => {
    const seeded = new Set(NOTIFICATION_TEMPLATES.map((t) => `${t.event_type}/${t.channel}`));
    for (const p of Object.values(PURPOSES)) for (const c of p.channels) expect(seeded.has(`${p.purpose}/${c}`)).toBe(true);
  });
  it('never offers a location, token, code or document-number variable', () => {
    const names = Object.values(PURPOSES).flatMap((p) => Object.keys(p.variables));
    for (const n of names) expect(n).not.toMatch(/otp|pin|token|password|latitude|longitude|location|document|licen[cs]e|account|card/i);
  });
  it('declares no marketing purpose and no SMS/WhatsApp mapping (disabled until approvals exist)', () => {
    for (const p of Object.values(PURPOSES)) { expect(p.classification).not.toBe('marketing'); expect(p.channels).not.toContain('sms'); expect(p.channels).not.toContain('whatsapp'); }
  });
});

describe('template rendering', () => {
  it('renders deterministically', () => {
    const r = render(def, 'in_app', tpl, { bookingNumber: 'SB-1' });
    expect(r).toEqual({ title: 'Booking SB-1 confirmed', body: 'Your booking SB-1 is confirmed.', html: null });
    expect(render(def, 'in_app', tpl, { bookingNumber: 'SB-1' })).toEqual(r);
  });
  it('rejects unknown variables, expressions, partials and prototype tricks', () => {
    for (const body of ['{{bookingNumber}} {{secret}}', '{{ bookingNumber | upper }}', '{{#if x}}', '{{> include}}', '${bookingNumber}', '<% x %>', '{{constructor}}', '{{__proto__}}', '{{a.b}}', '{{bookingNumber}', '{%x%}']) {
      expect(validateTemplate(def, 'in_app', { subject: 'S {{bookingNumber}}', body })).not.toHaveLength(0);
    }
  });
  it('requires required variables and values, and refuses non-string or multi-line values', () => {
    expect(validateTemplate(def, 'in_app', { subject: 'Hello', body: 'No variable' }).map((e) => e.code)).toContain('MISSING_REQUIRED_VARIABLE');
    expect(() => render(def, 'in_app', tpl, {})).toThrow(/no value/);
    expect(() => render(def, 'in_app', tpl, { bookingNumber: 5 as unknown as string })).toThrow(TemplateError);
    expect(() => render(def, 'in_app', tpl, { bookingNumber: 'a\r\nBcc: x@y.z' })).toThrow(/unsafe/);
    expect(() => render(def, 'in_app', tpl, { bookingNumber: 'x', rogue: 'y' })).toThrow(/not in the contract/);
  });
  it('is single-pass: a value containing a placeholder is not expanded again', () => {
    expect(render(def, 'in_app', tpl, { bookingNumber: '{{bookingNumber}}' }).body).toBe('Your booking {{bookingNumber}} is confirmed.');
  });
  it('escapes HTML for e-mail and leaves text untouched', () => {
    const e = render(def, 'email', { subject: 'S {{bookingNumber}}', body: 'Hi <b>{{bookingNumber}}</b>' }, { bookingNumber: '<script>alert(1)</script>' });
    expect(e.html).toContain('&lt;script&gt;');
    expect(e.html).not.toContain('<script>');
    expect(e.body).toContain('<script>'); // plain-text part is text
  });
  it('rejects URLs and script schemes in template text', () => {
    for (const body of ['See https://evil.example', 'javascript:alert(1)', 'www.evil.example', 'data:text/html;base64,AAAA']) {
      expect(validateTemplate(def, 'in_app', { subject: 'S {{bookingNumber}}', body: `${body} {{bookingNumber}}` }).map((e) => e.code)).toContain('URL_NOT_ALLOWED');
    }
  });
  it('blocks header injection in the subject', () => {
    expect(validateTemplate(def, 'email', { subject: 'Hi\r\nBcc: a@b.c {{bookingNumber}}', body: '{{bookingNumber}}' }).map((e) => e.code)).toContain('HEADER_INJECTION');
  });
  it('enforces channel length limits and the lock-screen variable subset', () => {
    expect(() => render(def, 'push', { subject: 'T', body: 'x'.repeat(300) + '{{bookingNumber}}' }, { bookingNumber: 'SB-1' })).toThrow(/limit/);
    const pay = PURPOSES['payment.captured'];
    expect(allowedVariables(pay, 'push')).toEqual(['bookingNumber']);
    expect(validateTemplate(pay, 'push', { subject: 'Paid', body: 'You paid {{amount}}' }).map((e) => e.code)).toContain('UNKNOWN_VARIABLE');
    expect(allowedVariables(pay, 'in_app')).toContain('amount');
  });
  it('previews with synthetic values only', () => {
    const s = sampleVariables(def);
    expect(s.bookingNumber).toBe('SB-000000');
    expect(render(def, 'in_app', tpl, s).title).toContain('SB-000000');
  });
  it('needs a title for in-app/push/e-mail and forbids one for sms/whatsapp', () => {
    expect(validateTemplate(def, 'in_app', { body: '{{bookingNumber}}' }).map((e) => e.code)).toContain('MISSING_TITLE');
    expect(validateTemplate(def, 'sms', { subject: 'x', body: '{{bookingNumber}}' }).map((e) => e.code)).toContain('TITLE_NOT_SUPPORTED');
  });
});

const facts = (o: Partial<EligibilityFacts> = {}): EligibilityFacts => ({
  channel: 'email', classification: 'transactional', userActive: true, providerEnabled: true, emailVerified: true, mobileVerified: true, eligibleDevices: 1,
  categoryPreference: true, channelWidePreference: undefined, externalDefaultAllow: false, ...o,
});
describe('eligibility, preference and consent evaluation', () => {
  it('denies inactive users first', () => expect(evaluateEligibility(facts({ userActive: false })).reason).toBe('user_inactive'));
  it('never sends marketing', () => expect(evaluateEligibility(facts({ classification: 'marketing' })).reason).toBe('marketing_not_approved'));
  it('fails closed for a disabled provider', () => expect(evaluateEligibility(facts({ providerEnabled: false })).reason).toBe('provider_disabled'));
  it('requires verified contact and an eligible device', () => {
    expect(evaluateEligibility(facts({ emailVerified: false })).reason).toBe('contact_unverified');
    expect(evaluateEligibility(facts({ channel: 'sms', mobileVerified: false })).reason).toBe('contact_unverified');
    expect(evaluateEligibility(facts({ channel: 'push', eligibleDevices: 0 })).reason).toBe('no_eligible_device');
  });
  it('requires explicit opt-in for external channels by default and honours the config switch', () => {
    expect(evaluateEligibility(facts({ categoryPreference: undefined })).reason).toBe('no_opt_in');
    expect(evaluateEligibility(facts({ categoryPreference: undefined, externalDefaultAllow: true })).allowed).toBe(true);
    expect(evaluateEligibility(facts({ categoryPreference: undefined, channelWidePreference: true })).allowed).toBe(true);
  });
  it('lets a category preference override the channel-wide one in both directions', () => {
    expect(evaluateEligibility(facts({ categoryPreference: false, channelWidePreference: true })).reason).toBe('opted_out');
    expect(evaluateEligibility(facts({ categoryPreference: true, channelWidePreference: false })).allowed).toBe(true);
    expect(evaluateEligibility(facts({ categoryPreference: undefined, channelWidePreference: false })).reason).toBe('opted_out');
  });
  it('honours an opt-out for external channels even for security and safety (no mandatory-communication policy is approved)', () => {
    for (const classification of ['security', 'safety'] as const) expect(evaluateEligibility(facts({ classification, categoryPreference: false })).reason).toBe('opted_out');
  });
  it('in-app is on by default, opt-out-able except security/safety', () => {
    expect(evaluateEligibility(facts({ channel: 'in_app', categoryPreference: undefined })).allowed).toBe(true);
    expect(evaluateEligibility(facts({ channel: 'in_app', categoryPreference: false })).reason).toBe('opted_out');
    expect(evaluateEligibility(facts({ channel: 'in_app', classification: 'security', categoryPreference: false })).allowed).toBe(true);
  });
});

describe('idempotency key', () => {
  const p = { outboxEventId: '11111111-1111-1111-1111-111111111111', purpose: 'booking.confirmed', userId: '22222222-2222-2222-2222-222222222222', channel: 'push' as const };
  it('is stable and independent of the template version', () => expect(dedupeKey(p)).toBe(dedupeKey({ ...p })));
  it('differs by event, purpose, recipient and channel', () => {
    const k = dedupeKey(p);
    for (const o of [{ outboxEventId: '33333333-3333-3333-3333-333333333333' }, { purpose: 'booking.cancelled' }, { userId: '44444444-4444-4444-4444-444444444444' }, { channel: 'email' as const }]) expect(dedupeKey({ ...p, ...o })).not.toBe(k);
  });
  it('fits the column', () => expect(dedupeKey(p).length).toBeLessThanOrEqual(200));
});

describe('retry policy', () => {
  const cfg = { maxAttempts: 3, baseMs: 1000, maxMs: 10000 };
  it('backs off exponentially, capped, with bounded jitter', () => {
    expect(backoffMs(1, cfg, () => 0.5)).toBe(1000);
    expect(backoffMs(2, cfg, () => 0.5)).toBe(2000);
    expect(backoffMs(10, cfg, () => 0.5)).toBe(10000);
    expect(backoffMs(2, cfg, () => 0)).toBe(1600); expect(backoffMs(2, cfg, () => 1)).toBe(2400);
  });
  it('retries temporary failures until exhausted, then fails', () => {
    expect(dispose({ kind: 'retryable', code: 'X' }, 1, cfg).action).toBe('retry');
    expect(dispose({ kind: 'retryable', code: 'X' }, 3, cfg)).toEqual({ action: 'fail', code: 'X_EXHAUSTED' });
  });
  it('honours retry-after but never beyond the cap', () => {
    expect(dispose({ kind: 'retryable', code: 'R', retryAfterMs: 5000 }, 1, cfg, () => 0.5)).toMatchObject({ action: 'retry', delayMs: 5000 });
    expect(dispose({ kind: 'retryable', code: 'R', retryAfterMs: 99999 }, 1, cfg)).toMatchObject({ delayMs: 10000 });
  });
  it('never auto-retries an unknown outcome, a permanent failure or an invalid recipient', () => {
    expect(dispose({ kind: 'unknown', code: 'U' }, 1, cfg).action).toBe('unknown');
    expect(dispose({ kind: 'permanent', code: 'P' }, 1, cfg).action).toBe('fail');
    expect(dispose({ kind: 'invalid_recipient', code: 'I' }, 1, cfg).action).toBe('invalid_recipient');
  });
  it('classifies SMTP errors conservatively and never carries error text', () => {
    expect(classifySmtpError({ responseCode: 550, command: 'RCPT TO' }).kind).toBe('invalid_recipient');
    expect(classifySmtpError({ responseCode: 554, command: 'DATA' }).kind).toBe('permanent');
    expect(classifySmtpError({ responseCode: 451 }).kind).toBe('retryable');
    expect(classifySmtpError({ code: 'ECONNREFUSED' }).kind).toBe('retryable');
    expect(classifySmtpError({ code: 'ETIMEDOUT', command: 'DATA' }).kind).toBe('unknown');
    expect(classifySmtpError({ code: 'ETIMEDOUT', command: 'CONN' }).kind).toBe('retryable');
    expect(classifySmtpError({ code: 'EAUTH' }).kind).toBe('permanent');
    expect(classifySmtpError(new Error('user@example.com secret'))).toEqual({ kind: 'unknown', code: 'SMTP_UNCLASSIFIED' });
  });
});

describe('providers', () => {
  const req = (to: string) => ({ idempotencyKey: 'n1', notificationId: 'n1', to, title: 't', body: 'b', html: null, locale: 'en' });
  const ac = new AbortController();
  it('the disabled provider is unconfigured, disabled and refuses to send', async () => {
    const p = new DisabledProvider('push');
    expect(p.status()).toMatchObject({ configured: false, enabled: false });
    expect(await p.send()).toEqual({ kind: 'permanent', code: 'PROVIDER_DISABLED' });
  });
  it('the mock provider is deterministic per recipient and records only accepted sends', async () => {
    const m = new MockProvider('push');
    expect((await m.send(req('token-ok'), ac.signal)).kind).toBe('accepted');
    expect(await m.send(req('token-ok'), ac.signal)).toEqual(await m.send(req('token-ok'), ac.signal));
    expect((await m.send(req('x-invalid'), ac.signal)).kind).toBe('invalid_recipient');
    expect((await m.send(req('x-retry'), ac.signal)).kind).toBe('retryable');
    expect((await m.send(req('x-permanent'), ac.signal)).kind).toBe('permanent');
    expect((await m.send(req('x-unknown'), ac.signal)).kind).toBe('unknown');
    expect(m.sent.every((r) => r.to === 'token-ok')).toBe(true);
  });
});
