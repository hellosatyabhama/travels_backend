import { ApiProperty } from '@nestjs/swagger';
import { PageMetaDto } from '../commercial/common';

/** Typed page envelope for Swagger (same shape as the Phase 12-14 lists). */
export function page<T>(item: new () => T, name: string) {
  class P { @ApiProperty({ type: [item] }) items: T[]; @ApiProperty({ type: PageMetaDto }) pagination: PageMetaDto; }
  Object.defineProperty(P, 'name', { value: name });
  return P;
}
export function paged<T>(r: { total: number; items: T[] }, q: { page: number; limit: number }) {
  const totalPages = Math.max(1, Math.ceil(r.total / q.limit));
  return { items: r.items, pagination: { page: q.page, limit: q.limit, total: r.total, totalPages, hasNextPage: q.page < totalPages, hasPreviousPage: q.page > 1 } };
}
export const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);
