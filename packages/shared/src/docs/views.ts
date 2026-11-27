import { dump as yamlDump, load as yamlLoad, CORE_SCHEMA } from "js-yaml";
import type { JSONValue } from "./types";
import { timestampMs } from "./doc-status";
import type { Condition, Op, Scalar, ViewContext, ViewDoc, ViewResult, ViewRow, ViewSpec } from "./view-types";

export type { Condition, Op, Scalar, ViewContext, ViewDoc, ViewResult, ViewRow, ViewSpec } from "./view-types";

// Views (doc types; design: "Doc types v2" in the Markbase vault). A view is a
// saved way to find documents by their properties: which ones (filter), in
// what order (sort), in what groups. Properties are whatever front matter
// people and agents write, read as written: no field means anything to the
// engine, so a team's own field is as queryable as any other. A view is
// evaluated whenever it is asked for, so a change to a property, or to the
// view, shows in the next answer.
//
// Pure: the server narrows the candidates with the property index and hands
// them here, so the API, an agent's tool and the tests all evaluate a view
// the same way.

const DEFAULT_LIMIT = 500;
const MAX_LIMIT = 2000;

/** The calendar day an instant falls on, in a time zone, as YYYY-MM-DD. */
export function dayIn(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);
}

/**
 * The day a date or date-time means for the viewer: a date is that date
 * wherever you are; a date-time is the day it falls on where you are. Null
 * when it isn't one.
 */
export function dayOf(value: string, timeZone: string): string | null {
  const t = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const ms = timestampMs(t);
  return Number.isNaN(ms) ? null : dayIn(new Date(ms), timeZone);
}

/**
 * A value as the query means it: `$me`, `$now`, `$today`, `$today+7d` /
 * `$today-1d`, `$params.<name>` (a list parameter stays a list); anything
 * else is itself. A `$params.<name>` that wasn't given is null.
 */
export function resolveValue(value: Scalar, ctx: ViewContext): Scalar | Scalar[] {
  if (typeof value !== "string" || !value.startsWith("$")) return value;
  if (value === "$me") return ctx.me;
  if (value === "$now") return ctx.now.toISOString();
  if (value.startsWith("$params.")) {
    const p = ctx.params?.[value.slice("$params.".length)];
    if (p === undefined || p === null) return null;
    if (Array.isArray(p)) return p.filter((x): x is Scalar => x === null || typeof x !== "object");
    return typeof p === "object" ? JSON.stringify(p) : p;
  }
  const m = value.match(/^\$today(?:([+-])(\d+)d)?$/);
  if (!m) return value;
  const days = m[2] ? Number(m[2]) * (m[1] === "-" ? -1 : 1) : 0;
  // Noon of the asker's day, so adding days never lands on the wrong one across a DST change.
  const noon = new Date(`${dayIn(ctx.now, ctx.timeZone)}T12:00:00Z`);
  return new Date(noon.getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

/** A field's value on a document, as written; undefined when missing or empty. */
export function fieldValue(doc: ViewDoc, field: string): JSONValue | undefined {
  switch (field) {
    case "$id": return doc.id;
    case "$title": return doc.title;
    case "$path": return doc.path ?? undefined;
    case "$vault_id": return doc.vault_id ?? undefined;
    case "$updated_at": return doc.updated_at;
  }
  const v = doc.properties[field];
  return v === null || v === "" || (Array.isArray(v) && v.length === 0) ? undefined : v;
}

/**
 * A path glob as a regular expression: `**` any number of folders, `*` any
 * characters within one, `?` one character. A glob ending in `/` covers
 * everything under that folder.
 */
export function globToRegExp(glob: string): RegExp {
  let g = glob.trim().replace(/^\.\//, "");
  if (g.endsWith("/")) g += "**";
  let re = "";
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === "*" && g[i + 1] === "*") {
      // "**/" matches zero or more folders; a trailing "**" anything at all.
      if (g[i + 2] === "/") {
        re += "(?:.*/)?";
        i += 2;
      } else {
        re += ".*";
        i += 1;
      }
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

/** Whether any of the globs matches any of the paths. */
export function pathsMatch(globs: readonly string[], paths: readonly string[]): boolean {
  const res = globs.map(globToRegExp);
  return paths.some((p) => {
    const path = p.trim().replace(/^\.\//, "");
    return res.some((re) => re.test(path));
  });
}

/** Order two values: numbers by number, dates by day, the rest as text. */
function compare(a: JSONValue, b: Scalar, ctx: ViewContext): number | null {
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "string" && typeof b === "string") {
    const da = dayOf(a, ctx.timeZone);
    const db = dayOf(b, ctx.timeZone);
    if (da && db) return da < db ? -1 : da > db ? 1 : 0;
    return a < b ? -1 : a > b ? 1 : 0;
  }
  return null;
}

/** Whether a document meets a condition. */
export function matches(doc: ViewDoc, cond: Condition, ctx: ViewContext): boolean {
  if ("all" in cond) return cond.all.every((c) => matches(doc, c, ctx));
  if ("any" in cond) return cond.any.some((c) => matches(doc, c, ctx));
  if ("not" in cond) return !matches(doc, cond.not, ctx);

  const actual = fieldValue(doc, cond.field);
  if (cond.op === "exists") return actual !== undefined;
  if (cond.op === "missing") return actual === undefined;
  const items: JSONValue[] = actual === undefined ? [] : Array.isArray(actual) ? actual : [actual];
  const given = Array.isArray(cond.value) ? cond.value : [cond.value ?? null];
  const resolved = given.flatMap((w) => resolveValue(w, ctx));

  if (cond.op === "path_matches") {
    const globs = items.filter((x): x is string => typeof x === "string");
    const paths = resolved.filter((x): x is string => typeof x === "string");
    return globs.length > 0 && paths.length > 0 && pathsMatch(globs, paths);
  }
  const eq = (x: JSONValue) => resolved.some((w) => x === w || compare(x, w, ctx) === 0);
  switch (cond.op) {
    case "eq":
    case "in":
      return items.some(eq);
    case "ne":
      return !items.some(eq);
    default: {
      const target = resolved[0];
      if (target === undefined) return false;
      return items.some((x) => {
        const c = compare(x, target, ctx);
        if (c === null) return false;
        return cond.op === "lt" ? c < 0 : cond.op === "lte" ? c <= 0 : cond.op === "gt" ? c > 0 : c >= 0;
      });
    }
  }
}

/**
 * Front matter every document a view can show must contain: its top-level
 * `field eq <literal>` conditions. The server hands this to the property
 * index (documents.properties @> …) to narrow the candidates; the view
 * itself still checks everything.
 */
export function requiredProperties(spec: ViewSpec): Record<string, Scalar> {
  const conds = spec.filter ? ("all" in spec.filter ? spec.filter.all : [spec.filter]) : [];
  const out: Record<string, Scalar> = {};
  for (const c of conds) {
    if (!("field" in c) || c.op !== "eq" || Array.isArray(c.value) || c.value === undefined || c.value === null) continue;
    if (c.field.startsWith("$")) continue;
    if (typeof c.value === "string" && c.value.startsWith("$")) continue;
    out[c.field] = c.value;
  }
  return out;
}

function groupKey(value: JSONValue | undefined, by: "value" | "day" | "relative_day", today: string, ctx: ViewContext): string {
  if (value === undefined) return "none";
  if (by === "value") return Array.isArray(value) ? String(value[0] ?? "none") : String(value);
  const day = typeof value === "string" ? dayOf(value, ctx.timeZone) : null;
  if (!day) return "none";
  if (by === "relative_day") return day < today ? "overdue" : day === today ? "today" : day;
  return day;
}

function sortValue(v: JSONValue | undefined): string | number | undefined {
  if (v === undefined) return undefined;
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "string") {
    // A date-time sorts by its instant; a date by the start of its day.
    const ms = timestampMs(v);
    return Number.isNaN(ms) ? v.toLowerCase() : ms;
  }
  return JSON.stringify(v);
}

/** Evaluate a view over candidate documents. */
export function runView(spec: ViewSpec, docs: readonly ViewDoc[], ctx: ViewContext): ViewResult {
  const today = dayIn(ctx.now, ctx.timeZone);
  const limit = Math.min(Math.max(spec.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
  const chosen = docs.filter((d) => !spec.filter || matches(d, spec.filter, ctx));

  const sort = spec.sort ?? [{ field: "$updated_at", order: "desc" as const }];
  chosen.sort((a, b) => {
    for (const s of sort) {
      const va = sortValue(fieldValue(a, s.field));
      const vb = sortValue(fieldValue(b, s.field));
      if (va === vb) continue;
      if (va === undefined) return 1;
      if (vb === undefined) return -1;
      const c = va < vb ? -1 : 1;
      return s.order === "desc" ? -c : c;
    }
    return a.id < b.id ? -1 : 1;
  });

  const columns = spec.columns ?? ["$title"];
  const rows: ViewRow[] = chosen.slice(0, limit).map((d) => ({
    id: d.id,
    title: d.title,
    path: d.path,
    vault_id: d.vault_id,
    updated_at: d.updated_at,
    fields: Object.fromEntries(columns.map((c) => [c, fieldValue(d, c) ?? null])),
  }));

  const result: ViewResult = { name: spec.name, title: spec.title ?? spec.name, today, time_zone: ctx.timeZone, rows };
  if (spec.group_by) {
    const { field, by } = spec.group_by;
    const byId = new Map(chosen.map((d) => [d.id, d]));
    const groups = new Map<string, ViewRow[]>();
    for (const row of rows) {
      const key = groupKey(fieldValue(byId.get(row.id)!, field), by, today, ctx);
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    const rank = (k: string) => (k === "overdue" ? 0 : k === "today" ? 1 : k === "none" ? 3 : 2);
    result.groups = [...groups.entries()]
      .sort(([a], [b]) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, rows]) => ({ key, rows }));
  }
  return result;
}

/** A view's name: what it is saved and asked for under. */
export const VIEW_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** A view spec from untrusted input (an agent's, a request's, a saved file's), or the reason it isn't one. */
export function parseViewSpec(input: unknown): { spec: ViewSpec } | { error: string } {
  const OPS: readonly Op[] = ["eq", "ne", "in", "exists", "missing", "lt", "lte", "gt", "gte", "path_matches"];
  const isScalar = (v: unknown): v is Scalar => v === null || ["string", "number", "boolean"].includes(typeof v);
  const cond = (c: unknown, depth: number): string | null => {
    if (depth > 8) return "filter is nested too deeply";
    if (!c || typeof c !== "object" || Array.isArray(c)) return "a condition must be an object";
    const o = c as Record<string, unknown>;
    if ("all" in o || "any" in o) {
      const list = (o.all ?? o.any) as unknown;
      if (!Array.isArray(list)) return "all / any take a list of conditions";
      for (const x of list) {
        const e = cond(x, depth + 1);
        if (e) return e;
      }
      return null;
    }
    if ("not" in o) return cond(o.not, depth + 1);
    if (typeof o.field !== "string" || !o.field) return "a condition needs a field";
    if (!OPS.includes(o.op as Op)) return `op must be one of ${OPS.join(", ")}`;
    const v = o.value;
    if (v !== undefined && !isScalar(v) && !(Array.isArray(v) && v.every(isScalar))) return "value must be text, a number, true/false, null, or a list of them";
    return null;
  };
  if (!input || typeof input !== "object" || Array.isArray(input)) return { error: "a view must be an object" };
  const s = input as Record<string, unknown>;
  if (s.name !== undefined && (typeof s.name !== "string" || !VIEW_NAME_RE.test(s.name))) {
    return { error: "name is lowercase letters, digits, - and _ (e.g. needs-review)" };
  }
  if (s.filter !== undefined) {
    const e = cond(s.filter, 0);
    if (e) return { error: e };
  }
  if (s.sort !== undefined && (!Array.isArray(s.sort) || !s.sort.every((x) => x && typeof (x as { field?: unknown }).field === "string"))) {
    return { error: "sort is a list of { field, order? }" };
  }
  if (s.group_by !== undefined) {
    const g = s.group_by as { field?: unknown; by?: unknown };
    if (typeof g?.field !== "string" || !["value", "day", "relative_day"].includes(g.by as string)) {
      return { error: "group_by is { field, by: value | day | relative_day }" };
    }
  }
  if (s.columns !== undefined && (!Array.isArray(s.columns) || !s.columns.every((c) => typeof c === "string"))) {
    return { error: "columns is a list of field names" };
  }
  if (s.limit !== undefined && (typeof s.limit !== "number" || !Number.isFinite(s.limit))) return { error: "limit is a number" };
  for (const k of ["title", "description"] as const) {
    if (s[k] !== undefined && typeof s[k] !== "string") return { error: `${k} is text` };
  }
  return { spec: { ...(s as unknown as ViewSpec), name: typeof s.name === "string" && s.name ? s.name : "custom" } };
}

/**
 * Values to set on documents, with `$params.<name>`, `$now`, `$today` and
 * `$me` resolved, as docs_updateWhere sets them.
 */
export function resolveValues(set: Record<string, JSONValue>, ctx: ViewContext): Record<string, JSONValue> {
  const one = (v: JSONValue): JSONValue => {
    if (Array.isArray(v)) return v.map(one);
    if (v !== null && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, one(x)]));
    return resolveValue(v as Scalar, ctx) as JSONValue;
  };
  return Object.fromEntries(Object.entries(set).map(([k, v]) => [k, one(v)]));
}

/** Where a saved view lives in a vault: `.markbase/views/<name>.yaml`. */
export function viewPath(name: string): string {
  return `.markbase/views/${name}.yaml`;
}

/** A saved view's file: the spec as YAML (core schema, so a date stays text). */
export function viewToYaml(spec: ViewSpec): string {
  return yamlDump(spec, { schema: CORE_SCHEMA, lineWidth: -1 });
}

/** A saved view from its file, or the reason it can't be read. */
export function viewFromYaml(text: string): { spec: ViewSpec } | { error: string } {
  let input: unknown;
  try {
    input = yamlLoad(text, { schema: CORE_SCHEMA });
  } catch (e) {
    return { error: `the view's file isn't YAML: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}` };
  }
  return parseViewSpec(input);
}
