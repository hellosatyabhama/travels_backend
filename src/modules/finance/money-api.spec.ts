import { apiToMinor, MAX_API_MINOR, MAX_MINOR, MoneyError, minorToApi, serializeMoney } from './money';

const code = (f: () => unknown) => { try { f(); } catch (e) { return e instanceof MoneyError ? e.code : `other:${String(e)}`; } return 'none'; };

describe('API money boundary: minorToApi (database / BigInt -> JSON integer)', () => {
  it('is exact at zero, one minor unit, a normal amount and the supported maximum, in both signs', () => {
    expect(minorToApi(0n)).toBe(0); expect(minorToApi('0')).toBe(0); expect(Object.is(minorToApi('-0'), -0)).toBe(false);
    expect(minorToApi(1n)).toBe(1); expect(minorToApi('105000')).toBe(105000); expect(minorToApi(-500n)).toBe(-500);
    expect(minorToApi(MAX_MINOR)).toBe(1_000_000_000_000_000); expect(minorToApi(-MAX_MINOR)).toBe(-1_000_000_000_000_000);
    expect(MAX_API_MINOR).toBeLessThan(Number.MAX_SAFE_INTEGER);
    expect(BigInt(minorToApi('999999999999999'))).toBe(999999999999999n); // exact round trip
  });
  it('refuses one unit beyond the range, unsafe numbers, fractions and non-integers (never rounds or truncates)', () => {
    expect(code(() => minorToApi(MAX_MINOR + 1n))).toBe('AMOUNT_OUT_OF_API_RANGE');
    expect(code(() => minorToApi(-MAX_MINOR - 1n))).toBe('AMOUNT_OUT_OF_API_RANGE');
    expect(code(() => minorToApi('9007199254740993'))).toBe('AMOUNT_OUT_OF_API_RANGE');
    expect(code(() => minorToApi(2 ** 53))).toBe('AMOUNT_OUT_OF_API_RANGE');
    for (const bad of ['1.5', '1e3', 'abc', '', ' 5', '+5', '0x10', 1.5, NaN, Infinity, true, {}, []]) expect([bad, code(() => minorToApi(bad))]).toEqual([bad, expect.stringMatching(/INVALID_AMOUNT|AMOUNT_OUT_OF_API_RANGE/)]);
  });
  it('an AGGREGATE beyond the range is refused although every part is valid', () => {
    const parts = Array.from({ length: 12 }, () => 900_000_000_000_000n);
    expect(parts.every((p) => minorToApi(p) === 900_000_000_000_000)).toBe(true);
    expect(code(() => minorToApi(parts.reduce((a, b) => a + b, 0n)))).toBe('AMOUNT_OUT_OF_API_RANGE');
  });
});

describe('API money boundary: apiToMinor (JSON request -> BigInt)', () => {
  it('accepts only a JSON integer inside the range; the sign is allowed only where the field is signed', () => {
    expect(apiToMinor(0)).toBe(0n); expect(apiToMinor(1)).toBe(1n); expect(apiToMinor(1_000_000_000_000_000)).toBe(MAX_MINOR);
    expect(apiToMinor(-5, { signed: true })).toBe(-5n);
    expect(code(() => apiToMinor(-1))).toBe('INVALID_AMOUNT');
    expect(code(() => apiToMinor(1_000_000_000_000_001))).toBe('AMOUNT_OUT_OF_API_RANGE');
    expect(code(() => apiToMinor(-1_000_000_000_000_001, { signed: true }))).toBe('AMOUNT_OUT_OF_API_RANGE');
  });
  it('refuses strings (even digit strings), fractions, NaN, Infinity, unsafe integers, null and booleans', () => {
    for (const bad of ['100', '1.5', 'abc', 1.5, 0.1, NaN, Infinity, 2 ** 53, 9007199254740993, null, undefined, true, {}]) expect([bad, code(() => apiToMinor(bad))]).toEqual([bad, 'INVALID_AMOUNT']);
  });
});

describe('API money boundary: serializeMoney (response walker)', () => {
  it('converts only properties named *Minor, at any depth, preserving null and leaving everything else untouched', () => {
    const when = new Date('2026-01-01T00:00:00Z'); const buf = Buffer.from('x');
    const out: any = serializeMoney({
      totalMinor: '105000', balance: { pendingMinor: '0', paidMinor: 90000n, adjustmentsMinor: '-250', flatFeeMinor: null, maybeMinor: undefined },
      items: [{ netMinor: '1', commissionBps: 1000, rateBps: '250', quantity: '3', invoiceNumber: '000123', reference: 'PO-0001', checksum: 'ab12', currency: 'INR' }],
      details: { shortfallMinor: '42', note: 'x' }, when, buf,
    });
    expect(out.totalMinor).toBe(105000); expect(out.balance).toEqual({ pendingMinor: 0, paidMinor: 90000, adjustmentsMinor: -250, flatFeeMinor: null, maybeMinor: undefined });
    expect(out.items[0]).toEqual({ netMinor: 1, commissionBps: 1000, rateBps: '250', quantity: '3', invoiceNumber: '000123', reference: 'PO-0001', checksum: 'ab12', currency: 'INR' });
    expect(out.details.shortfallMinor).toBe(42); expect(out.when).toBe(when); expect(out.buf).toBe(buf);
    expect(typeof out.totalMinor).toBe('number'); expect(JSON.parse(JSON.stringify(out)).balance.paidMinor).toBe(90000);
  });
  it('fails closed on an out-of-range or malformed money value instead of returning it', () => {
    expect(code(() => serializeMoney({ a: { totalMinor: (MAX_MINOR + 1n).toString() } }))).toBe('AMOUNT_OUT_OF_API_RANGE');
    expect(code(() => serializeMoney([{ x: [{ amountMinor: 'not-money' }] }]))).toBe('INVALID_AMOUNT');
    expect(code(() => serializeMoney({ amountMinor: '1.50' }))).toBe('INVALID_AMOUNT');
  });
  it('inside exception `details` an out-of-range figure is shown as null with an explicit marker, never hidden and never failing the list; elsewhere it still fails', () => {
    const big = (MAX_MINOR * 3n).toString();
    expect(serializeMoney({ items: [{ id: 'x', details: { diffMinor: big, expectedMinor: '5', reason: 'r' } }] })).toEqual({ items: [{ id: 'x', details: { diffMinor: null, diffMinorOutOfRange: true, expectedMinor: 5, reason: 'r' } }] });
    expect(code(() => serializeMoney({ items: [{ totalMinor: big }] }))).toBe('AMOUNT_OUT_OF_API_RANGE');
    expect(code(() => serializeMoney({ details: { diffMinor: 'not-money' } }))).toBe('INVALID_AMOUNT');
  });
});
