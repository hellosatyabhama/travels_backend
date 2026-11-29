/**
 * Schema specification DSL. One spec drives BOTH the SQL migration and the
 * TypeORM entity so that they cannot drift apart.
 *
 * Column string:  "<name> <type> [flags...]"
 *   flags:
 *     null              nullable (default NOT NULL)
 *     pk                primary-key member (use with noId for composite keys)
 *     d=<expr>          default expression (no spaces; use ~ for a space)
 *     gen=<expr>        GENERATED ALWAYS ... STORED expression (no spaces)
 *     fk=<table>[.col][:cascade|restrict|setnull]   foreign key (default restrict)
 *     lfk=<same>        like fk but created in the final cross-domain migration
 *     in=a|b|c          CHECK (col IN (...)) + generated TS union/const
 *     nn / pos          CHECK (col >= 0) / CHECK (col > 0)
 *     uq / ix           single-column unique / plain index
 *     sec               sensitive: select:false on the entity
 *   types: uuid text citext varchar(n) char(n) int smallint bigint numeric(p,s)
 *          double boolean timestamptz date time jsonb inet bytea text[] uuid[]
 *          tstzrange daterange int4range geo:Point geo:MultiPolygon geo:LineString
 *          shorthands: ccy (ISO-4217 char(3) default INR), money (bigint >= 0),
 *          smoney (signed bigint), bps (int 0..10000), phone (E.164), sha256 (hex char(64))
 */
export interface TableSpec {
  name: string;
  module: string;
  cls?: string;
  cols: string[];
  /** c=created_at u=updated_at(+trigger) d=deleted_at v=version. Default 'cu'. */
  std?: string;
  noId?: boolean;
  /** "name: expression" */
  ck?: string[];
  /** "[u:|gist:|gin:]name: columns [| where]" */
  ix?: string[];
  /** "name: USING gist (...) WHERE (...)" */
  ex?: string[];
  /** PARTITION BY clause body, e.g. 'RANGE (recorded_at)' */
  partitionBy?: string;
  /** extra statements run after the table exists (triggers, comments ...) */
  sql?: string[];
  /** attach fn_forbid_mutation trigger (append-only table) */
  appendOnly?: boolean;
  /** immutable once inserted except through allowed columns: forbid DELETE only */
  noDelete?: boolean;
  desc: string;
  /** Domain classification for documentation */
  kind:
    | 'master'
    | 'transactional'
    | 'association'
    | 'configuration'
    | 'historical'
    | 'audit'
    | 'event'
    | 'integration';
}

export interface MigrationSpec {
  /**
   * Applied migration: its file is immutable and is never rewritten. The spec still
   * describes the FINAL schema; later hand-written forward migrations bring the live
   * database to that state (verified by scripts/db-gen/verify.ts).
   */
  frozen?: boolean;
  ts: number;
  name: string;
  batch: string;
  /** the final cross-domain migration: receives all late (lfk) foreign keys */
  final?: boolean;
  pre?: string[];
  tables: TableSpec[];
  post?: string[];
  downPost?: string[];
}
