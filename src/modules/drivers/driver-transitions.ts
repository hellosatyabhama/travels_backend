import type { ApprovalStatus } from './driver-rules';

export type DriverAction = 'approve' | 'reject' | 'request_changes' | 'suspend' | 'reinstate';

interface Rule { from: readonly ApprovalStatus[]; to: ApprovalStatus; reasonRequired: boolean }

/**
 * Driver approval transitions (decision D-35 style engineering proposal, pending business confirmation). The schema defines the six
 * approval statuses; the SRS defines no driver workflow, so the minimum set of moves is listed explicitly and everything else is refused:
 *
 *   approve          under_review                      -> approved   (needs the approval prerequisites: see AdminDriversService)
 *   request_changes  under_review                      -> changes_requested   (reason: what must be fixed)
 *   reject           under_review | changes_requested  -> rejected   (reason; final in Phase 11: re-application is deferred)
 *   suspend          approved                          -> suspended  (reason; existing commitments are reported, never cancelled)
 *   reinstate        suspended                         -> approved   (reason; eligibility is fully re-evaluated, not assumed)
 *
 * A driver in `pending_documents` has not asked for a decision yet: only the driver can move them to `under_review` (onboarding submit).
 * `rejected` is terminal. Approval status and operational eligibility are independent columns: eligibility is DERIVED (DriverEligibilityService).
 */
export const DRIVER_RULES: Record<DriverAction, Rule> = {
  approve: { from: ['under_review'], to: 'approved', reasonRequired: false },
  request_changes: { from: ['under_review'], to: 'changes_requested', reasonRequired: true },
  reject: { from: ['under_review', 'changes_requested'], to: 'rejected', reasonRequired: true },
  suspend: { from: ['approved'], to: 'suspended', reasonRequired: true },
  reinstate: { from: ['suspended'], to: 'approved', reasonRequired: true },
};

export const DRIVER_ACTIONS = Object.keys(DRIVER_RULES) as DriverAction[];

export function canApply(action: DriverAction, from: ApprovalStatus): boolean { return DRIVER_RULES[action].from.includes(from); }
export function allowedDriverActions(from: ApprovalStatus): DriverAction[] { return DRIVER_ACTIONS.filter((a) => canApply(a, from)); }
