import { bigintTransformer as t } from './bigint.transformer';

describe('bigintTransformer', () => {
  it('returns native bigint above Number.MAX_SAFE_INTEGER without precision loss', () => {
    expect(t.from('9007199254740993')).toBe(9007199254740993n);
  });

  it('serialises bigint to a decimal string and passes null through', () => {
    expect(t.to(9007199254740993n)).toBe('9007199254740993');
    expect(t.to(null)).toBeNull();
  });

  it('throws instead of silently rounding an unsafe JavaScript number', () => {
    expect(() => t.to(2 ** 53)).toThrow(RangeError);
    expect(() => t.to(1.5)).toThrow(RangeError);
    expect(t.to(105000)).toBe('105000');
  });

  it('passes FindOperator-style objects through', () => {
    const op = { _type: 'moreThan', _value: 1 };
    expect(t.to(op)).toBe(op);
  });
});
