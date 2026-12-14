import { allowedDriverActions, canApply, DRIVER_RULES } from './driver-transitions';
import { onboardingState, canSubmitOnboarding, isRealDay, normaliseLicenceClass } from './driver-rules';
import type { ApprovalStatus } from './driver-rules';

const STATES: ApprovalStatus[] = ['pending_documents', 'under_review', 'approved', 'changes_requested', 'suspended', 'rejected'];

describe('driver approval transitions', () => {
  it('lists exactly the intended moves per state', () => {
    expect(Object.fromEntries(STATES.map((s) => [s, allowedDriverActions(s)]))).toEqual({
      pending_documents: [], under_review: ['approve', 'request_changes', 'reject'], approved: ['suspend'],
      changes_requested: ['reject'], suspended: ['reinstate'], rejected: [],
    });
  });
  it('rejected is terminal and a driver cannot be approved without asking for review', () => {
    for (const a of Object.keys(DRIVER_RULES) as Array<keyof typeof DRIVER_RULES>) expect(canApply(a, 'rejected')).toBe(false);
    expect(canApply('approve', 'pending_documents')).toBe(false);
    expect(canApply('approve', 'suspended')).toBe(false);
  });
  it('requires a reason for every move except approval', () => {
    expect(Object.entries(DRIVER_RULES).filter(([, r]) => !r.reasonRequired).map(([a]) => a)).toEqual(['approve']);
  });
});

describe('driver onboarding rules', () => {
  const base = { approval: 'pending_documents' as ApprovalStatus, eligibility: 'ineligible' as const, profileComplete: true, licencePresent: true, licenceExpired: false, missingDocuments: [], rejectedDocuments: [] };
  it('derives the navigation state in priority order', () => {
    expect(onboardingState({ ...base, profileComplete: false })).toBe('incomplete_profile');
    expect(onboardingState({ ...base, licencePresent: false })).toBe('missing_licence');
    expect(onboardingState({ ...base, licenceExpired: true })).toBe('missing_licence');
    expect(onboardingState({ ...base, missingDocuments: ['A'] })).toBe('missing_documents');
    expect(onboardingState({ ...base, rejectedDocuments: ['A'] })).toBe('documents_rejected');
    expect(onboardingState(base)).toBe('ready_to_submit');
    expect(onboardingState({ ...base, approval: 'changes_requested' })).toBe('ready_to_submit');
    expect(onboardingState({ ...base, approval: 'under_review' })).toBe('pending_review');
    expect(onboardingState({ ...base, approval: 'approved' })).toBe('approved_ineligible');
    expect(onboardingState({ ...base, approval: 'approved', eligibility: 'eligible' })).toBe('approved_eligible');
    expect(onboardingState({ ...base, approval: 'suspended' })).toBe('suspended');
    expect(onboardingState({ ...base, approval: 'rejected' })).toBe('rejected');
  });
  it('submission needs an open state and a complete profile, licence and documents', () => {
    expect(canSubmitOnboarding(base)).toBe(true);
    expect(canSubmitOnboarding({ ...base, approval: 'under_review' })).toBe(false);
    expect(canSubmitOnboarding({ ...base, approval: 'approved' })).toBe(false);
    expect(canSubmitOnboarding({ ...base, missingDocuments: ['A'] })).toBe(false);
    expect(canSubmitOnboarding({ ...base, rejectedDocuments: ['A'] })).toBe(false);
    expect(canSubmitOnboarding({ ...base, licenceExpired: true })).toBe(false);
  });
  it('validates real calendar days and normalises licence classes', () => {
    expect(isRealDay('2026-02-28')).toBe(true);
    expect(isRealDay('2026-02-30')).toBe(false);
    expect(isRealDay('2026-2-3')).toBe(false);
    expect(normaliseLicenceClass('  lmv   nt ')).toBe('LMV NT');
  });
});
