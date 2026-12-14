import { DataSource, EntityManager } from 'typeorm';
import { paginate } from '../../common/utils/pagination.util';

export interface PageSpec {
  select: string;
  from: string;
  where: string[];
  vals: unknown[];
  orderBy: string; // already validated against an allow-list, never user text
  page: number;
  limit: number;
}

/** Binds a value and returns its `$n` placeholder. */
export function binder(vals: unknown[]) {
  return (v: unknown): string => { vals.push(v); return `$${vals.length}`; };
}

/** Deterministic page: the chosen order, then the unique id. `from` must alias the main table as `t`. */
export async function pageOf<T>(db: DataSource | EntityManager, s: PageSpec, map: (r: any) => T) {
  const where = s.where.length ? `WHERE ${s.where.join(' AND ')}` : '';
  const total = Number((await db.query(`SELECT count(*) AS n FROM ${s.from} ${where}`, s.vals))[0].n);
  const vals = [...s.vals, s.limit, (s.page - 1) * s.limit];
  const rows = await db.query(
    `SELECT ${s.select} FROM ${s.from} ${where} ORDER BY ${s.orderBy}, t.id ASC LIMIT $${vals.length - 1} OFFSET $${vals.length}`, vals);
  return paginate(rows.map(map), total, s.page, s.limit);
}

export const pageLimit = (requested: number, max = 100) => Math.max(1, Math.min(requested || 20, max));
