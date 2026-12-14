import { advanceDue, divRoundHalfUp, type PaymentTerms } from './pure';

const full: PaymentTerms = { mode: 'full', bps: null, fixedMinor: null };
const pct = (bps: number): PaymentTerms => ({ mode: 'percent', bps, fixedMinor: null });
const fixed = (n: number): PaymentTerms => ({ mode: 'fixed', bps: null, fixedMinor: n });

describe('advance payment', () => {
  it('full takes the whole total', () => expect(advanceDue(full, 105000n)).toBe(105000n));
  it('percent rounds half-up in paise', () => {
    expect(advanceDue(pct(2500), 105000n)).toBe(26250n);
    expect(advanceDue(pct(3333), 1001n)).toBe(334n); // 333.6333 -> 334
    expect(advanceDue(pct(5000), 3n)).toBe(2n);      // 1.5 -> 2
  });
  it('fixed is capped at the total and a zero total needs nothing', () => {
    expect(advanceDue(fixed(50000), 105000n)).toBe(50000n);
    expect(advanceDue(fixed(500000), 105000n)).toBe(105000n);
    expect(advanceDue(full, 0n)).toBe(0n);
  });
  it('never exceeds the total, whatever the percentage', () => expect(advanceDue(pct(10000), 777n)).toBe(777n));
  it('is exact for large amounts', () => {
    const big = 999_999_999_999n;
    expect(advanceDue(pct(3333), big)).toBe(divRoundHalfUp(big * 3333n, 10000n));
  });
});
