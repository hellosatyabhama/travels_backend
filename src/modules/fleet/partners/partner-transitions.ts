export type PartnerAction = 'approve' | 'reject' | 'suspend' | 'reinstate' | 'activate' | 'deactivate';
export type PartnerApproval = 'pending' | 'approved' | 'rejected' | 'suspended';
export type PartnerOperational = 'inactive' | 'active' | 'suspended';

export interface PartnerState { approval: PartnerApproval; operational: PartnerOperational }

interface Rule {
  from: { approval: PartnerApproval; operational?: PartnerOperational };
  to: PartnerState | ((s: PartnerState) => PartnerState);
  reasonRequired: boolean;
}

/**
 * Engineering proposal, pending business confirmation (decision D-19): the schema defines the statuses and two CHECK
 * constraints (active requires approved; approved requires an approver); the SRS defines no partner workflow, so the
 * minimum set of moves is listed explicitly and everything else is refused. No re-open of a rejected partner exists.
 *
 *   approve    pending   -> approved                      (operational stays inactive: go-live is a separate decision)
 *   reject     pending   -> rejected
 *   activate   approved + inactive -> operational active
 *   deactivate approved + active   -> operational inactive
 *   suspend    approved  -> suspended, operational suspended
 *   reinstate  suspended -> approved, operational inactive (must be activated again explicitly)
 */
export const PARTNER_RULES: Record<PartnerAction, Rule> = {
  approve: { from: { approval: 'pending' }, to: { approval: 'approved', operational: 'inactive' }, reasonRequired: false },
  reject: { from: { approval: 'pending' }, to: { approval: 'rejected', operational: 'inactive' }, reasonRequired: true },
  activate: { from: { approval: 'approved', operational: 'inactive' }, to: (s) => ({ ...s, operational: 'active' }), reasonRequired: false },
  deactivate: { from: { approval: 'approved', operational: 'active' }, to: (s) => ({ ...s, operational: 'inactive' }), reasonRequired: true },
  suspend: { from: { approval: 'approved' }, to: { approval: 'suspended', operational: 'suspended' }, reasonRequired: true },
  reinstate: { from: { approval: 'suspended' }, to: { approval: 'approved', operational: 'inactive' }, reasonRequired: true },
};

export const ACTION_AUDIT: Record<PartnerAction, 'approved' | 'rejected' | 'suspended' | 'reinstated' | 'activated' | 'deactivated'> = {
  approve: 'approved', reject: 'rejected', suspend: 'suspended', reinstate: 'reinstated', activate: 'activated', deactivate: 'deactivated',
};

export function allowedActions(s: PartnerState): PartnerAction[] {
  return (Object.keys(PARTNER_RULES) as PartnerAction[]).filter((a) => matches(a, s));
}

function matches(a: PartnerAction, s: PartnerState): boolean {
  const f = PARTNER_RULES[a].from;
  return f.approval === s.approval && (f.operational === undefined || f.operational === s.operational);
}

/** Returns the next state, or null when the action is not allowed from the current state. */
export function nextState(a: PartnerAction, s: PartnerState): PartnerState | null {
  if (!matches(a, s)) return null;
  const to = PARTNER_RULES[a].to;
  return typeof to === 'function' ? to(s) : to;
}
