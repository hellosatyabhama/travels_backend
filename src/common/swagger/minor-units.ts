/**
 * OpenAPI shape of an amount in minor units (paise) in the Phase 12 / 13 customer and booking APIs: a JSON INTEGER, `int64`.
 * Deliberately WITHOUT minimum or maximum: no business or technical bound is asserted here (a fare discount line is legitimately negative, and the
 * pricing engine owns every limit). Runtime values were already integers; this only makes the documentation say so. The finance module has its own
 * bounded variant (`finance/money-schema.ts`).
 */
export const MINOR = { type: 'integer', format: 'int64' } as const;
