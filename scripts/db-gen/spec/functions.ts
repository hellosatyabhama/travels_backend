/** Shared PL/pgSQL helpers created in the first migration. */
export const SHARED_FUNCTIONS: string[] = [
  `CREATE FUNCTION fn_set_updated_at() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$$`,

  // Append-only / non-deletable tables.
  `CREATE FUNCTION fn_forbid_mutation() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION '% on % is not permitted: table is append-only / non-deletable', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'integrity_constraint_violation';
END
$$`,

  // Rows in a "locked" status (published / issued) become immutable.
  // args: locked_status, allowed_next_statuses_csv, allowed_changing_columns...
  `CREATE FUNCTION fn_forbid_locked_change() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  allowed text[] := TG_ARGV[2:];
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = TG_ARGV[0] THEN
      RAISE EXCEPTION 'DELETE of % row in status % is not permitted', TG_TABLE_NAME, TG_ARGV[0]
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = TG_ARGV[0] THEN
    IF NEW.status <> OLD.status AND NOT (NEW.status = ANY (string_to_array(TG_ARGV[1], ','))) THEN
      RAISE EXCEPTION '% status transition % -> % is not permitted', TG_TABLE_NAME, OLD.status, NEW.status
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF (to_jsonb(NEW) - allowed - 'status') IS DISTINCT FROM (to_jsonb(OLD) - allowed - 'status') THEN
      RAISE EXCEPTION '% row in status % is immutable', TG_TABLE_NAME, TG_ARGV[0]
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$`,

  // Child rows of a locked parent cannot be inserted / changed / deleted.
  // args: parent_table, fk_column, locked_status
  `CREATE FUNCTION fn_forbid_child_change_when_locked() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  parent_id uuid;
  parent_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    parent_id := (to_jsonb(OLD) ->> TG_ARGV[1])::uuid;
  ELSE
    parent_id := (to_jsonb(NEW) ->> TG_ARGV[1])::uuid;
  END IF;
  EXECUTE format('SELECT status FROM %I WHERE id = $1', TG_ARGV[0]) INTO parent_status USING parent_id;
  IF parent_status = TG_ARGV[2] THEN
    RAISE EXCEPTION '% of % is not permitted: parent % is %', TG_OP, TG_TABLE_NAME, TG_ARGV[0], TG_ARGV[2]
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$$`,

  // Specific columns may never change after insert (immutable snapshots).
  `CREATE FUNCTION fn_forbid_column_change() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  col text;
BEGIN
  FOREACH col IN ARRAY TG_ARGV LOOP
    IF (to_jsonb(NEW) -> col) IS DISTINCT FROM (to_jsonb(OLD) -> col) THEN
      RAISE EXCEPTION 'column %.% is immutable', TG_TABLE_NAME, col
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END
$$`,

  // Non-sequential, customer-facing business references (Crockford base32).
  `CREATE FUNCTION fn_generate_reference(prefix text, len integer) RETURNS text LANGUAGE plpgsql SET search_path = public, pg_temp VOLATILE AS $$
DECLARE
  alphabet CONSTANT text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  bytes bytea := gen_random_bytes(len);
  result text := prefix;
  i integer;
BEGIN
  FOR i IN 0..len - 1 LOOP
    result := result || substr(alphabet, (get_byte(bytes, i) & 31) + 1, 1);
  END LOOP;
  RETURN result;
END
$$`,
];

export const SHARED_FUNCTIONS_DOWN: string[] = [
  'DROP FUNCTION IF EXISTS fn_generate_reference(text, integer)',
  'DROP FUNCTION IF EXISTS fn_forbid_column_change()',
  'DROP FUNCTION IF EXISTS fn_forbid_child_change_when_locked()',
  'DROP FUNCTION IF EXISTS fn_forbid_locked_change()',
  'DROP FUNCTION IF EXISTS fn_forbid_mutation()',
  'DROP FUNCTION IF EXISTS fn_set_updated_at()',
];
