import { Transform } from 'class-transformer';
import { registerDecorator, ValidationOptions } from 'class-validator';
import { normalizeMobile } from '../../auth/identifiers/identifier.util';

// eslint-disable-next-line no-control-regex
const CONTROL = new RegExp('[\\x00-\\x1f\\x7f-\\x9f' + String.fromCharCode(0x2028, 0x2029) + ']', 'g');

/** Trims, NFC-normalises and strips control characters from a single-line text field. Empty becomes null. */
export const CleanText = () =>
  Transform(({ value }) => {
    if (typeof value !== 'string') return value;
    const v = value.normalize('NFC').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim();
    return v === '' ? null : v;
  });

/** Normalises a mobile number to E.164; invalid input is left as-is so validation rejects it. */
export const E164 = () =>
  Transform(({ value }) => {
    if (typeof value !== 'string') return value;
    return normalizeMobile(value) ?? value;
  });

export const ToBool = () => Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value));

export function IsTimeZone(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isTimeZone',
      target: object.constructor,
      propertyName,
      options: { message: 'timezone must be a valid IANA time zone', ...options },
      validator: {
        validate(value: unknown) {
          if (typeof value !== 'string' || value.length > 64) return false;
          try {
            new Intl.DateTimeFormat('en', { timeZone: value });
            return true;
          } catch {
            return false;
          }
        },
      },
    });
}

export function IsPastDate(maxAgeYears: number, options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isPastDate',
      target: object.constructor,
      propertyName,
      options: { message: `${propertyName} must be a real calendar date in the past (YYYY-MM-DD)`, ...options },
      validator: {
        validate(value: unknown) {
          if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
          const d = new Date(`${value}T00:00:00Z`);
          if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) return false;
          const now = new Date();
          const oldest = new Date(Date.UTC(now.getUTCFullYear() - maxAgeYears, now.getUTCMonth(), now.getUTCDate()));
          return d <= now && d >= oldest;
        },
      },
    });
}
