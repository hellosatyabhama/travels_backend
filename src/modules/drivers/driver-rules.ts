/**
 * Pure driver rules shared by the self-service and administrative services. No I/O.
 *
 * Authentication status, driver approval and driver operational eligibility are three independent things:
 * a driver can sign in (authentication) while still `pending_documents` (approval) and `ineligible` (eligibility).
 */

export type ApprovalStatus = 'pending_documents' | 'under_review' | 'approved' | 'changes_requested' | 'suspended' | 'rejected';
export type EligibilityStatus = 'ineligible' | 'eligible';

/** Approval states in which the driver may still edit onboarding data (licence, profile) and submit for review. */
export const DRIVER_EDITABLE_STATES: readonly ApprovalStatus[] = ['pending_documents', 'changes_requested'];

/** Document statuses that count as "submitted" for the onboarding check (a rejected or expired document does not). */
export const LIVE_DOCUMENT_STATES: readonly string[] = ['uploaded', 'under_review', 'approved'];

export interface OnboardingInput {
  approval: ApprovalStatus;
  eligibility: EligibilityStatus;
  profileComplete: boolean;
  licencePresent: boolean;
  licenceExpired: boolean;
  missingDocuments: string[];
  rejectedDocuments: string[];
}

export type OnboardingState =
  | 'incomplete_profile' | 'missing_licence' | 'missing_documents' | 'documents_rejected' | 'ready_to_submit' | 'pending_review'
  | 'approved_ineligible' | 'approved_eligible' | 'suspended' | 'rejected';

/** The mobile navigation state, derived (never stored) so it cannot drift from the facts it summarises. */
export function onboardingState(i: OnboardingInput): OnboardingState {
  switch (i.approval) {
    case 'rejected': return 'rejected';
    case 'suspended': return 'suspended';
    case 'approved': return i.eligibility === 'eligible' ? 'approved_eligible' : 'approved_ineligible';
    case 'under_review': return 'pending_review';
    default:
      if (!i.profileComplete) return 'incomplete_profile';
      if (!i.licencePresent || i.licenceExpired) return 'missing_licence';
      if (i.missingDocuments.length) return 'missing_documents';
      if (i.rejectedDocuments.length) return 'documents_rejected';
      return 'ready_to_submit';
  }
}

export function canSubmitOnboarding(i: OnboardingInput): boolean {
  return (DRIVER_EDITABLE_STATES as readonly string[]).includes(i.approval) && i.profileComplete && i.licencePresent && !i.licenceExpired
    && i.missingDocuments.length === 0 && i.rejectedDocuments.length === 0;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar date in YYYY-MM-DD form (rejects 2026-02-30 and other roll-overs). */
export function isRealDay(v: string): boolean {
  if (!ISO_DAY.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** Normalises a licence class as printed on a licence: trimmed, single spaces, upper case. Not a mapping to any vehicle class (D-30). */
export function normaliseLicenceClass(v: string): string {
  return v.normalize('NFKC').trim().replace(/\s+/g, ' ').toUpperCase();
}
