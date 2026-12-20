import { MAX_API_MINOR } from './money';

/**
 * OpenAPI shape of a finance money property: a JSON INTEGER number of minor units (paise), exactly as the platform contract since Phase 12. Internally amounts stay BigInt
 * (exact arithmetic, BIGINT columns); `serializeMoney` converts at the API boundary and refuses what cannot be exact. Range: +-10^15 (inside Number.MAX_SAFE_INTEGER).
 * MONEY_OUT / MONEY_IN are non-negative; MONEY_OUT_SIGNED is for amounts that can legitimately be negative (adjustments, net).
 */
export const MONEY_OUT = { type: 'integer', format: 'int64', minimum: 0, maximum: MAX_API_MINOR, example: 90000 } as const;
export const MONEY_OUT_SIGNED = { type: 'integer', format: 'int64', minimum: -MAX_API_MINOR, maximum: MAX_API_MINOR, example: -500 } as const;
export const MONEY_IN = MONEY_OUT;
