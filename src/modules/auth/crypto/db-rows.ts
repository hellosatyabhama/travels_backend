/**
 * TypeORM's `query()` returns `[rows, affectedCount]` for UPDATE/DELETE ... RETURNING on PostgreSQL
 * but a plain row array for SELECT/INSERT. This normalises both shapes to the returned rows.
 */
export function returnedRows<T = Record<string, unknown>>(result: unknown): T[] {
  if (Array.isArray(result) && result.length === 2 && Array.isArray(result[0]) && typeof result[1] === 'number') return result[0] as T[];
  return Array.isArray(result) ? (result as T[]) : [];
}
