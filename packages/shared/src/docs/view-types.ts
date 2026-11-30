import type { JSONValue } from "./types";

// The shapes of a view and of what it answers (views.ts evaluates them). Apart
// from the engine and with nothing but types, so code that only shows a view's
// answer imports no document code at all.

export type Scalar = string | number | boolean | null;

/**
 * eq / ne / in: equal to (one of) the values. A list field matches when any
 * item does.
 * exists / missing: the field is set, or isn't.
 * lt / lte / gt / gte: numbers by number, dates by the asker's day, the rest as text.
 * path_matches: the field holds path globs (`src/billing/**`) and at least
 * one of them matches one of the paths given as the value.
 */
export type Op = "eq" | "ne" | "in" | "exists" | "missing" | "lt" | "lte" | "gt" | "gte" | "path_matches";

export type Condition =
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition }
  | { field: string; op: Op; value?: Scalar | Scalar[] };

/**
 * A view: which documents (filter), in what order (sort), in what groups.
 * Values in it may be `$me`, `$today`, `$today+7d`, `$now`, or
 * `$params.<name>`, given when the view is queried.
 */
export interface ViewSpec {
  /** How it is asked for: "today", "needs-review". */
  name: string;
  /** How it is shown. */
  title?: string;
  /** What it is for, for whoever finds it later. */
  description?: string;
  filter?: Condition;
  /** In order of precedence. A document without the field sorts last either way. */
  sort?: { field: string; order?: "asc" | "desc" }[];
  /**
   * `value`: one group per value. `day`: one per calendar day (and "none").
   * `relative_day`: "overdue", "today", then one per later day, then "none".
   */
  group_by?: { field: string; by: "value" | "day" | "relative_day" };
  /** Fields to show for each document. */
  columns?: string[];
  /** At most this many documents (default 500). */
  limit?: number;
}

/**
 * A document as a view sees it: its front matter, read as written, plus
 * `$id`, `$title`, `$path`, `$vault_id` and `$updated_at`.
 */
export interface ViewDoc {
  id: string;
  title: string;
  path: string | null;
  vault_id: string | null;
  owner_id: string;
  updated_at: string;
  properties: Record<string, JSONValue>;
}

/** What a view's values can refer to: who is asking, when and where, and the query's parameters. */
export interface ViewContext {
  /** The asker: `human:<id>` or `agent:<name>`. */
  me: string;
  now: Date;
  timeZone: string;
  /** `$params.<name>`. */
  params?: Record<string, JSONValue>;
}

export interface ViewRow {
  id: string;
  title: string;
  path: string | null;
  vault_id: string | null;
  updated_at: string;
  /** The view's columns, as the view reads them. */
  fields: Record<string, JSONValue>;
}

export interface ViewResult {
  name: string;
  title: string;
  /** The asker's day (YYYY-MM-DD), what `$today` meant. */
  today: string;
  time_zone: string;
  rows: ViewRow[];
  /** With `group_by`: the rows again, in groups, in order. */
  groups?: { key: string; rows: ViewRow[] }[];
}
