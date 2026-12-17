import type { Channel, Classification } from './types';

/**
 * Delivery eligibility, evaluated twice: when the orchestrator creates a notification and AGAIN immediately before an external send (so an opt-out,
 * a suspended account or a revoked session after queueing is honoured). Pure and deterministic; the caller supplies current facts.
 *
 * Precedence (first match wins) - documented in docs/notifications/notification-preferences-and-consent.md:
 *   1. recipient not active                       -> deny user_inactive
 *   2. classification marketing                   -> deny marketing_not_approved   (no marketing policy exists; nothing is ever sent)
 *   3. channel provider not enabled               -> deny provider_disabled         (external channels only)
 *   4. no verified contact / no eligible device   -> deny contact_unverified | no_eligible_device
 *   5. explicit opt-out for the category          -> deny opted_out
 *      (applies to external channels for EVERY classification: no mandatory-communication policy is approved, so we fail closed;
 *       for in-app, security and safety notifications cannot be switched off)
 *   6. in-app                                      -> allow
 *   7. explicit opt-in for the category, else channel-wide opt-in ('*') -> allow
 *   8. otherwise                                   -> allow only if NOTIFICATION_EXTERNAL_DEFAULT_ALLOW (default false) else deny no_opt_in
 */
export interface EligibilityFacts {
  channel: Channel;
  classification: Classification;
  userActive: boolean;
  providerEnabled: boolean;
  emailVerified: boolean;
  mobileVerified: boolean;
  eligibleDevices: number;
  /** explicit preference rows: true/false/undefined (no row) */
  categoryPreference: boolean | undefined;
  channelWidePreference: boolean | undefined;
  externalDefaultAllow: boolean;
}
export type EligibilityReason =
  | 'user_inactive' | 'marketing_not_approved' | 'provider_disabled' | 'contact_unverified' | 'no_eligible_device' | 'opted_out' | 'no_opt_in';
export interface Eligibility { allowed: boolean; reason?: EligibilityReason }

const deny = (reason: EligibilityReason): Eligibility => ({ allowed: false, reason });

export function evaluateEligibility(f: EligibilityFacts): Eligibility {
  if (!f.userActive) return deny('user_inactive');
  if (f.classification === 'marketing') return deny('marketing_not_approved');
  const external = f.channel !== 'in_app';
  if (external && !f.providerEnabled) return deny('provider_disabled');
  if (f.channel === 'email' && !f.emailVerified) return deny('contact_unverified');
  if ((f.channel === 'sms' || f.channel === 'whatsapp') && !f.mobileVerified) return deny('contact_unverified');
  if (f.channel === 'push' && f.eligibleDevices < 1) return deny('no_eligible_device');
  const explicit = f.categoryPreference;
  if (explicit === false) {
    const mandatoryInApp = !external && (f.classification === 'security' || f.classification === 'safety');
    if (!mandatoryInApp) return deny('opted_out');
  }
  if (!external) return { allowed: true };
  if (explicit === true) return { allowed: true };
  if (explicit === undefined && f.channelWidePreference === false) return deny('opted_out');
  if (explicit === undefined && f.channelWidePreference === true) return { allowed: true };
  return f.externalDefaultAllow ? { allowed: true } : deny('no_opt_in');
}
