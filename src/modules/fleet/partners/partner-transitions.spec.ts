import { PARTNER_RULES, allowedActions, nextState, type PartnerAction, type PartnerState } from './partner-transitions';

const ALL = Object.keys(PARTNER_RULES) as PartnerAction[];
const STATES: PartnerState[] = [];
for (const approval of ['pending', 'approved', 'rejected', 'suspended'] as const)
  for (const operational of ['inactive', 'active', 'suspended'] as const) STATES.push({ approval, operational });

describe('partner status transitions', () => {
  it('follows the documented table', () => {
    expect(nextState('approve', { approval: 'pending', operational: 'inactive' })).toEqual({ approval: 'approved', operational: 'inactive' });
    expect(nextState('reject', { approval: 'pending', operational: 'inactive' })).toEqual({ approval: 'rejected', operational: 'inactive' });
    expect(nextState('activate', { approval: 'approved', operational: 'inactive' })).toEqual({ approval: 'approved', operational: 'active' });
    expect(nextState('deactivate', { approval: 'approved', operational: 'active' })).toEqual({ approval: 'approved', operational: 'inactive' });
    expect(nextState('suspend', { approval: 'approved', operational: 'active' })).toEqual({ approval: 'suspended', operational: 'suspended' });
    expect(nextState('suspend', { approval: 'approved', operational: 'inactive' })).toEqual({ approval: 'suspended', operational: 'suspended' });
    expect(nextState('reinstate', { approval: 'suspended', operational: 'suspended' })).toEqual({ approval: 'approved', operational: 'inactive' });
  });

  it('refuses everything else: rejected is terminal, suspended allows only reinstate, repeats are illegal', () => {
    expect(allowedActions({ approval: 'rejected', operational: 'inactive' })).toEqual([]);
    expect(allowedActions({ approval: 'suspended', operational: 'suspended' })).toEqual(['reinstate']);
    expect(allowedActions({ approval: 'pending', operational: 'inactive' }).sort()).toEqual(['approve', 'reject']);
    expect(nextState('approve', { approval: 'approved', operational: 'inactive' })).toBeNull();
    expect(nextState('activate', { approval: 'approved', operational: 'active' })).toBeNull();
    expect(nextState('activate', { approval: 'pending', operational: 'inactive' })).toBeNull();
  });

  it('never produces a state the database CHECK constraints reject (active needs approved)', () => {
    for (const s of STATES) for (const a of ALL) {
      const n = nextState(a, s);
      if (n) expect(n.operational !== 'active' || n.approval === 'approved').toBe(true);
    }
  });

  it('requires a reason for every action that restricts or refuses', () => {
    expect(ALL.filter((a) => PARTNER_RULES[a].reasonRequired).sort()).toEqual(['deactivate', 'reinstate', 'reject', 'suspend']);
  });
});
