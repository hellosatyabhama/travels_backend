import type { Channel } from './types';
import type { PurposeDef } from './registry';

/**
 * Deterministic, logic-less template rendering. A template is plain text with `{{name}}` placeholders and NOTHING else: no expressions, helpers,
 * partials, includes, filters or property paths, so there is no template-injection surface to defend. Variables are strings from the registry's
 * contract; a variable value is inserted verbatim (escaped for HTML) and is never re-scanned for placeholders (single pass).
 */
export class TemplateError extends Error {
  constructor(readonly code: string, message: string, readonly detail?: string) { super(message); this.name = 'TemplateError'; }
}

const PLACEHOLDER = /\{\{\s*([A-Za-z][A-Za-z0-9_]{0,39})\s*\}\}/g;
// Anything that looks like template syntax but is not a plain placeholder is rejected rather than silently shown to a customer.
const STRAY_BRACES = /\{\{|\}\}|\{%|%\}|\$\{|<%|%>/;
const CONTROL = new RegExp('[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f-\\u009f\\u2028\\u2029]');
const HEADER_BREAK = new RegExp('[\\r\\n\\u2028\\u2029]');
const URL_LIKE = /\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.|javascript:|data:|vbscript:)/i;

export const MAX_LEN: Record<Channel, { title: number; body: number }> = {
  in_app: { title: 120, body: 1000 }, push: { title: 65, body: 240 }, email: { title: 150, body: 5000 }, sms: { title: 0, body: 320 }, whatsapp: { title: 0, body: 1000 },
};

export const LOCALE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;

export function placeholdersOf(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(PLACEHOLDER)) out.push(m[1]);
  return out;
}

/** Variables a channel may use for this purpose (lock-screen channels get only the lock-screen-safe subset). */
export function allowedVariables(def: PurposeDef, channel: Channel): string[] {
  const lock = channel === 'push' || channel === 'sms' || channel === 'whatsapp';
  return Object.entries(def.variables).filter(([, d]) => !lock || d.lockScreenSafe).map(([k]) => k);
}

/** Static validation of template text (no variable values needed): used on save, preview and publish. Returns every problem found. */
export function validateTemplate(def: PurposeDef, channel: Channel, t: { subject?: string | null; body: string }): TemplateError[] {
  const errs: TemplateError[] = [];
  const allowed = new Set(allowedVariables(def, channel));
  const required = Object.entries(def.variables).filter(([k, d]) => d.required && allowed.has(k)).map(([k]) => k);
  const max = MAX_LEN[channel];
  const check = (label: 'subject' | 'body', text: string) => {
    if (CONTROL.test(text)) errs.push(new TemplateError('CONTROL_CHARACTER', `${label} contains a control character`));
    if (label === 'subject' && HEADER_BREAK.test(text)) errs.push(new TemplateError('HEADER_INJECTION', 'subject must be a single line'));
    if (URL_LIKE.test(text)) errs.push(new TemplateError('URL_NOT_ALLOWED', `${label} must not contain a URL or script scheme (navigation is supplied by the app, not by text)`));
    const used = placeholdersOf(text);
    for (const name of used) if (!allowed.has(name)) errs.push(new TemplateError('UNKNOWN_VARIABLE', `${label} uses {{${name}}}, which is not allowed for ${def.purpose}/${channel}`, name));
    if (STRAY_BRACES.test(text.replace(PLACEHOLDER, ''))) errs.push(new TemplateError('INVALID_SYNTAX', `${label} contains template syntax other than {{name}}`));
  };
  check('body', t.body);
  if (!t.body.trim()) errs.push(new TemplateError('EMPTY_BODY', 'body is empty'));
  if (t.subject) check('subject', t.subject);
  if (channel === 'in_app' || channel === 'push' || channel === 'email') {
    if (!t.subject || !t.subject.trim()) errs.push(new TemplateError('MISSING_TITLE', `${channel} templates need a subject/title`));
  } else if (t.subject) errs.push(new TemplateError('TITLE_NOT_SUPPORTED', `${channel} templates have no subject`));
  const used = new Set([...placeholdersOf(t.body), ...placeholdersOf(t.subject ?? '')]);
  for (const r of required) if (!used.has(r)) errs.push(new TemplateError('MISSING_REQUIRED_VARIABLE', `required variable {{${r}}} is not used`, r));
  if (t.subject && t.subject.length > max.title * 3) errs.push(new TemplateError('TOO_LONG', 'subject is too long'));
  if (t.body.length > max.body * 3) errs.push(new TemplateError('TOO_LONG', 'body is too long'));
  return errs;
}

export const escapeHtml = (s: string): string => s.replace(/[&<>"'`]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' })[c]!);

export interface Rendered { title: string | null; body: string; html: string | null }

/** Renders a validated template with concrete variables. Throws TemplateError on any contract violation; never returns partial output. */
export function render(def: PurposeDef, channel: Channel, t: { subject?: string | null; body: string }, vars: Record<string, unknown>): Rendered {
  const problems = validateTemplate(def, channel, t);
  if (problems.length) throw problems[0];
  const allowed = new Set(allowedVariables(def, channel));
  for (const k of Object.keys(vars)) {
    if (!allowed.has(k) && !(k in def.variables)) throw new TemplateError('UNKNOWN_VARIABLE', `variable ${k} is not in the contract for ${def.purpose}`, k);
  }
  const sub = (text: string, html: boolean): string => text.replace(PLACEHOLDER, (_m, name: string) => {
    const val = vars[name];
    if (val === undefined || val === null || val === '') throw new TemplateError('MISSING_VARIABLE', `variable ${name} has no value`, name);
    if (typeof val !== 'string') throw new TemplateError('INVALID_VARIABLE_TYPE', `variable ${name} must be a string`, name);
    if (CONTROL.test(val) || HEADER_BREAK.test(val) || val.length > 200) throw new TemplateError('INVALID_VARIABLE_VALUE', `variable ${name} has an unsafe value`, name);
    return html ? escapeHtml(val) : val;
  });
  const title = t.subject ? sub(t.subject, false).trim() : null;
  const body = sub(t.body, false).trim();
  const max = MAX_LEN[channel];
  if ((title && title.length > max.title) || body.length > max.body) throw new TemplateError('TOO_LONG', `rendered content exceeds the ${channel} limit`);
  const html = channel === 'email' ? `<p>${sub(t.body, true).trim().split(/\n{2,}/).map((p) => p.replace(/\n/g, '<br>')).join('</p><p>')}</p>` : null;
  return { title, body, html };
}

/** Synthetic values for previews. Clearly fictional; never read from the database. */
export function sampleVariables(def: PurposeDef): Record<string, string> {
  const s: Record<string, string> = { bookingNumber: 'SB-000000', pickupAt: '2030-01-01T09:00:00.000Z', newPickupAt: '2030-01-02T09:00:00.000Z', amount: 'INR 1000.00', ticketNumber: 'TKT-000000' };
  return Object.fromEntries(Object.keys(def.variables).map((k) => [k, s[k] ?? `sample-${k}`]));
}
