/**
 * Strict validator of a real response body against the generated OpenAPI document. It is deliberately stricter than the documentation tools clients use:
 * an undocumented field, a missing required field, a null where the schema is not nullable, a wrong primitive type, a non-integer where `integer` is declared,
 * an enum violation and an unparsable `date-time` are all errors. Used by the customer contract tests so the documentation can never drift from the runtime.
 */
export interface OpenApiDoc { paths: Record<string, any>; components: { schemas: Record<string, any> } }

export class SchemaValidator {
  constructor(private readonly doc: OpenApiDoc) {}

  deref(s: any): any {
    if (!s) return s;
    if (s.$ref) return this.deref(this.doc.components.schemas[s.$ref.split('/').pop()!]);
    if (Array.isArray(s.allOf) && s.allOf.length === 1) {
      const inner = this.deref(s.allOf[0]);
      return { ...inner, ...(s.nullable !== undefined ? { nullable: s.nullable } : {}), ...(s.description ? { description: s.description } : {}) };
    }
    return s;
  }

  /** The documented JSON schema of one response status of an operation (path without the /v1 prefix). */
  responseSchema(method: string, path: string, status: number): any {
    const op = (this.doc.paths[`/v1${path}`] ?? this.doc.paths[path])?.[method];
    if (!op) throw new Error(`no documented operation ${method.toUpperCase()} ${path}`);
    const sch = op.responses?.[String(status)]?.content?.['application/json']?.schema;
    if (!sch) throw new Error(`${method.toUpperCase()} ${path} documents no JSON ${status} response`);
    return sch;
  }

  validate(value: unknown, schema: any, at = '$'): string[] {
    const s = this.deref(schema);
    if (!s) return [`${at}: no schema`];
    if (value === null) return s.nullable || (Array.isArray(s.type) && s.type.includes('null')) ? [] : [`${at}: null but the schema is not nullable`];
    if (Array.isArray(s.oneOf) || Array.isArray(s.anyOf)) {
      const alts = (s.oneOf ?? s.anyOf) as any[];
      const results = alts.map((a) => this.validate(value, a, at));
      return results.some((r) => r.length === 0) ? [] : [`${at}: matches none of the documented alternatives`];
    }
    const errs: string[] = [];
    if (s.enum && !s.enum.includes(value)) errs.push(`${at}: ${JSON.stringify(value)} not in enum ${JSON.stringify(s.enum)}`);
    switch (s.type) {
      case 'array':
        if (!Array.isArray(value)) return [`${at}: expected array, got ${typeof value}`];
        value.forEach((x, i) => errs.push(...this.validate(x, s.items, `${at}[${i}]`)));
        return errs;
      case 'integer': return typeof value === 'number' && Number.isInteger(value) ? errs : [...errs, `${at}: expected integer, got ${JSON.stringify(value)}`];
      case 'number': return typeof value === 'number' && Number.isFinite(value) ? errs : [...errs, `${at}: expected number, got ${typeof value}`];
      case 'boolean': return typeof value === 'boolean' ? errs : [...errs, `${at}: expected boolean, got ${typeof value}`];
      case 'string':
        if (typeof value !== 'string') return [...errs, `${at}: expected string, got ${typeof value}`];
        if (s.format === 'date-time' && Number.isNaN(Date.parse(value))) errs.push(`${at}: not a date-time`);
        return errs;
      case undefined: if (!s.properties) return errs; // an explicitly unconstrained value (documented as any)
      // falls through to the object rules when properties are documented
      case 'object': default: {
        if (typeof value !== 'object' || Array.isArray(value)) return [`${at}: expected object, got ${Array.isArray(value) ? 'array' : typeof value}`];
        const props = s.properties as Record<string, any> | undefined;
        if (!props) return s.additionalProperties || s.type === undefined ? errs : [...errs, `${at}: the schema documents an object with no properties (undocumented structure)`];
        for (const k of Object.keys(value as object)) {
          if (props[k]) errs.push(...this.validate((value as any)[k], props[k], `${at}.${k}`));
          else if (!s.additionalProperties) errs.push(`${at}.${k}: UNDOCUMENTED field`);
        }
        for (const k of s.required ?? []) if (!(k in (value as object))) errs.push(`${at}.${k}: required but absent`);
        return errs;
      }
    }
  }

  /** Validate a full response: the body against the schema documented for `status`. */
  validateResponse(method: string, path: string, status: number, body: unknown): string[] {
    return this.validate(body, this.responseSchema(method, path, status));
  }

  /** Every schema name reachable from the given operations (for property-type scans). */
  reachableSchemas(pathPrefixes: RegExp): Map<string, any> {
    const seen = new Map<string, any>();
    const visit = (s: any) => {
      if (!s || typeof s !== 'object') return;
      if (s.$ref) { const n = s.$ref.split('/').pop()!; if (!seen.has(n)) { seen.set(n, this.doc.components.schemas[n]); visit(this.doc.components.schemas[n]); } return; }
      for (const v of Object.values(s)) visit(v);
    };
    for (const [path, item] of Object.entries(this.doc.paths)) if (pathPrefixes.test(path)) visit(item);
    return seen;
  }
}
