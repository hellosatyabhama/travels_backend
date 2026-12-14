import { GENERIC_TARGETS, REASON_REQUIRED, VEHICLE_STATUSES, canMove, movesFrom, normalizeRegistration, REGISTRATION_PATTERN } from './vehicle-rules';

describe('vehicle rules', () => {
  it('normalises registration numbers (uppercase, no spaces or hyphens) without inventing a format', () => {
    expect(normalizeRegistration('ka 01-ab 1234')).toBe('KA01AB1234');
    expect(REGISTRATION_PATTERN.test(normalizeRegistration('ka 01-ab 1234'))).toBe(true);
    expect(REGISTRATION_PATTERN.test('AB12')).toBe(false);
    expect(REGISTRATION_PATTERN.test('KA01!AB1234')).toBe(false);
  });

  it('retired is final and every other state can reach retired', () => {
    expect(movesFrom('retired')).toEqual([]);
    for (const s of VEHICLE_STATUSES.filter((x) => x !== 'retired')) expect(canMove(s, 'retired')).toBe(true);
  });

  it('active is only reachable from non-active live states and never from itself', () => {
    expect(canMove('active', 'active')).toBe(false);
    for (const s of ['pending_approval', 'inactive', 'maintenance', 'suspended'] as const) expect(canMove(s, 'active')).toBe(true);
    expect(canMove('active', 'pending_approval')).toBe(false);
    expect(canMove('inactive', 'pending_approval')).toBe(false);
  });

  it('the generic status endpoint cannot target active, and every generic target needs a reason', () => {
    expect(GENERIC_TARGETS).not.toContain('active');
    for (const t of GENERIC_TARGETS) expect(REASON_REQUIRED).toContain(t);
    expect(REASON_REQUIRED).not.toContain('active');
  });
});
