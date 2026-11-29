import { applyBps, fromMinor, sumMinor, toMinor } from './money';

describe('money helpers', () => {
  it('converts major to minor units with half-up rounding', () => {
    expect(toMinor('10.005')).toBe(1001n);
    expect(toMinor('10.004')).toBe(1000n);
    expect(toMinor(0.1) + toMinor(0.2)).toBe(30n);
  });

  it('formats minor units without floating point', () => {
    expect(fromMinor(9007199254740993n)).toBe('90071992547409.93');
  });

  it('applies basis points half-up', () => {
    expect(applyBps(10050n, 500)).toBe(503n); // 502.5 -> 503
    expect(applyBps(100n, 10000)).toBe(100n);
    expect(() => applyBps(1n, 10001)).toThrow(RangeError);
  });

  it('sums bigint amounts beyond Number.MAX_SAFE_INTEGER', () => {
    expect(sumMinor([9007199254740992n, 1n])).toBe(9007199254740993n);
  });
});
