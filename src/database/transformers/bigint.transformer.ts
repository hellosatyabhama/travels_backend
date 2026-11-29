import { ValueTransformer } from 'typeorm';

/**
 * PostgreSQL BIGINT is returned by node-postgres as a string because values
 * above 2^53 cannot be represented by a JavaScript number. Money columns are
 * therefore surfaced as native `bigint` and never pass through `Number`.
 */
export const bigintTransformer: ValueTransformer = {
  to(value?: bigint | string | number | null | object) {
    if (value === null || value === undefined) return value;
    // Pass FindOperator objects (MoreThan, In, ...) through untouched.
    if (typeof value === 'object') return value;
    if (typeof value === 'number' && !Number.isSafeInteger(value)) {
      throw new RangeError('Unsafe integer supplied for a BIGINT column');
    }
    return value.toString();
  },
  from(value?: string | null) {
    return value === null || value === undefined ? value : BigInt(value);
  },
};
