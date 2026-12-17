import { aggregatePush } from './delivery.service';

describe('aggregatePush (one logical push, several device requests)', () => {
  const acc = { kind: 'accepted', providerRef: 'r' } as const;
  it('any accepted device makes the notification sent (failed devices are not retried: it would duplicate the accepted ones)', () => {
    expect(aggregatePush([{ kind: 'permanent', code: 'X' }, acc]).kind).toBe('accepted');
    expect(aggregatePush([{ kind: 'unknown', code: 'T' }, acc]).kind).toBe('accepted');
  });
  it('no acceptance: unknown wins over retryable wins over permanent (the most cautious reading)', () => {
    expect(aggregatePush([{ kind: 'retryable', code: 'R' }, { kind: 'unknown', code: 'U' }]).kind).toBe('unknown');
    expect(aggregatePush([{ kind: 'permanent', code: 'P' }, { kind: 'retryable', code: 'R' }]).kind).toBe('retryable');
  });
  it('every device failing permanently or with an invalid token is a permanent failure; no devices is permanent too', () => {
    expect(aggregatePush([{ kind: 'invalid_recipient', code: 'I' }, { kind: 'invalid_recipient', code: 'I' }])).toEqual({ kind: 'permanent', code: 'ALL_TOKENS_INVALID' });
    expect(aggregatePush([{ kind: 'permanent', code: 'P' }]).kind).toBe('permanent');
    expect(aggregatePush([]).kind).toBe('permanent');
  });
});
