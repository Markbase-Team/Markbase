import { describe, it, expect } from "vitest";
import {
  dayOf,
  globToRegExp,
  matches,
  parseViewSpec,
  pathsMatch,
  requiredProperties,
  resolveValue,
  resolveValues,
  runView,
  viewFromYaml,
  viewPath,
  viewToYaml,
  type ViewContext,
  type ViewDoc,
  type ViewSpec,
} from "../../src/docs/views";
import type { JSONValue } from "../../src/docs/types";

const ME = "human:me";
// 9pm on Nov 25 in Los Angeles: already the 26th in UTC.
const ctx: ViewContext = { me: ME, now: new Date("2026-11-26T05:00:00Z"), timeZone: "America/Los_Angeles" };

const doc = (title: string, properties: Record<string, JSONValue>): ViewDoc => ({
  id: title, title, path: null, vault_id: "v1", owner_id: "me", updated_at: "2026-11-20T00:00:00Z", properties,
});
const spec = (s: unknown): ViewSpec => {
  const parsed = parseViewSpec(s);
  if ("error" in parsed) throw new Error(parsed.error);
  return parsed.spec;
};
const titles = (v: ViewSpec, docs: ViewDoc[], c: ViewContext = ctx) => runView(v, docs, c).rows.map((r) => r.title);

describe("values", () => {
  it("resolves $me, $now, days relative to the asker's today, and parameters", () => {
    expect(resolveValue("$me", ctx)).toBe(ME);
    expect(resolveValue("$now", ctx)).toBe("2026-11-26T05:00:00.000Z");
    expect(resolveValue("$today", ctx)).toBe("2026-11-25");
    expect(resolveValue("$today+7d", ctx)).toBe("2026-12-02");
    expect(resolveValue("$today-1d", ctx)).toBe("2026-11-24");
    const p = { ...ctx, params: { sha: "abc123", files: ["a.ts", "b.ts"] } };
    expect(resolveValue("$params.sha", p)).toBe("abc123");
    expect(resolveValue("$params.files", p)).toEqual(["a.ts", "b.ts"]);
    expect(resolveValue("$params.missing", p)).toBeNull();
    expect(resolveValue("plain", ctx)).toBe("plain");
  });

  it("reads a date as that day anywhere, and a date-time as its day where the asker is", () => {
    expect(dayOf("2026-11-28", "Asia/Shanghai")).toBe("2026-11-28");
    expect(dayOf("2026-11-28T03:00:00Z", "America/Los_Angeles")).toBe("2026-11-27");
    expect(dayOf("not a date", "UTC")).toBeNull();
  });

  it("resolves the values an update sets, inside lists and objects too", () => {
    const p = { ...ctx, params: { sha: "abc123" } };
    expect(resolveValues({ review_commit: "$params.sha", at: "$now", by: "$me", n: 2, list: ["$params.sha", "x"] }, p)).toEqual({
      review_commit: "abc123", at: "2026-11-26T05:00:00.000Z", by: ME, n: 2, list: ["abc123", "x"],
    });
  });
});

describe("path globs", () => {
  it("matches folders, wildcards and exact files", () => {
    expect(globToRegExp("src/billing/**").test("src/billing/invoice/pay.ts")).toBe(true);
    expect(globToRegExp("src/billing/").test("src/billing/pay.ts")).toBe(true);
    expect(globToRegExp("src/*.ts").test("src/a.ts")).toBe(true);
    expect(globToRegExp("src/*.ts").test("src/x/a.ts")).toBe(false);
    expect(globToRegExp("**/*.sql").test("supabase/migrations/1.sql")).toBe(true);
    expect(globToRegExp("**/*.sql").test("top.sql")).toBe(true);
    expect(globToRegExp("README.md").test("README.md")).toBe(true);
    expect(globToRegExp("a.b").test("axb")).toBe(false);
  });

  it("says whether any glob matches any path", () => {
    expect(pathsMatch(["src/billing/**", "docs/"], ["./src/billing/pay.ts"])).toBe(true);
    expect(pathsMatch(["src/billing/**"], ["src/auth/login.ts"])).toBe(false);
  });
});

describe("example 1: a todo list, and today as a view of it", () => {
  // Todos are documents; their properties are whatever their writers chose.
  const todos = [
    doc("Due today", { type: "todo", due: "2026-11-25", priority: 1 }),
    doc("Due today, lower priority", { type: "todo", due: "2026-11-25", priority: 3 }),
    doc("Due tomorrow", { type: "todo", due: "2026-11-26" }),
    doc("Done today", { type: "todo", due: "2026-11-25", done: true }),
    doc("Overdue", { type: "todo", due: "2026-11-23" }),
    doc("A note due today", { type: "note", due: "2026-11-25" }),
  ];
  const today = spec({
    name: "today",
    filter: { all: [{ field: "type", op: "eq", value: "todo" }, { field: "done", op: "ne", value: true }, { field: "due", op: "eq", value: "$today" }] },
    sort: [{ field: "priority" }],
    columns: ["$title", "due", "priority"],
  });

  it("lists exactly today's open todos, in the asker's time zone, sorted as asked", () => {
    expect(titles(today, todos)).toEqual(["Due today", "Due today, lower priority"]);
    // In Shanghai it is already the 26th.
    expect(titles(today, todos, { ...ctx, timeZone: "Asia/Shanghai" })).toEqual(["Due tomorrow"]);
  });

  it("changes when a property changes", () => {
    const moved = todos.map((d) => (d.title === "Due today" ? doc(d.title, { ...d.properties, due: "2026-11-26" }) : d));
    expect(titles(today, moved)).toEqual(["Due today, lower priority"]);
  });

  it("changes when the view changes", () => {
    const twoDays = spec({ ...today, filter: { all: [{ field: "type", op: "eq", value: "todo" }, { field: "done", op: "ne", value: true }, { field: "due", op: "lte", value: "$today+1d" }] }, sort: [{ field: "due" }] });
    expect(titles(twoDays, todos)).toEqual(["Overdue", "Due today", "Due today, lower priority", "Due tomorrow"]);
  });

  it("groups by day when asked", () => {
    const byDay = spec({ name: "upcoming", filter: { field: "type", op: "eq", value: "todo" }, group_by: { field: "due", by: "relative_day" } });
    expect(runView(byDay, todos, ctx).groups!.map((g) => g.key)).toEqual(["overdue", "today", "2026-11-26"]);
  });

  it("narrows candidates to the literal equalities only", () => {
    expect(requiredProperties(today)).toEqual({ type: "todo" });
  });
});

describe("example 2: the documents a commit affects, and the ones that need review", () => {
  const docs = [
    doc("Billing runbook", { covers: ["src/billing/**"] }),
    doc("Payments design", { covers: ["src/billing/pay.ts", "docs/payments.md"] }),
    doc("Auth runbook", { covers: "src/auth/" }),
    doc("No covers", {}),
    doc("Already flagged", { needs_review: true }),
  ];
  const affected = spec({ name: "affected-by-commit", filter: { field: "covers", op: "path_matches", value: "$params.files" } });
  const needsReview = spec({ name: "needs-review", filter: { field: "needs_review", op: "eq", value: true } });

  it("finds the documents whose covers match the commit's files", () => {
    const c = { ...ctx, params: { files: ["src/billing/pay.ts", "README.md"] } };
    expect(titles(affected, docs, c).sort()).toEqual(["Billing runbook", "Payments design"]);
    expect(titles(affected, docs, { ...ctx, params: { files: ["src/auth/session.ts"] } })).toEqual(["Auth runbook"]);
    expect(titles(affected, docs, { ...ctx, params: { files: ["infra/main.tf"] } })).toEqual([]);
    expect(titles(affected, docs, ctx)).toEqual([]);
  });

  it("lists what needs review", () => {
    expect(titles(needsReview, docs)).toEqual(["Already flagged"]);
  });
});

describe("matching", () => {
  it("matches a list when any item does", () => {
    const d = doc("Tagged", { tags: ["db", "oncall"] });
    expect(matches(d, { field: "tags", op: "eq", value: "db" }, ctx)).toBe(true);
    expect(matches(d, { field: "tags", op: "in", value: ["queue", "oncall"] }, ctx)).toBe(true);
    expect(matches(d, { field: "tags", op: "ne", value: "db" }, ctx)).toBe(false);
  });

  it("treats empty values as missing", () => {
    expect(matches(doc("Empty", { a: "", b: [], c: null }), { all: [{ field: "a", op: "missing" }, { field: "b", op: "missing" }, { field: "c", op: "missing" }] }, ctx)).toBe(true);
  });
});

describe("parseViewSpec", () => {
  it("refuses what isn't a view, with the reason", () => {
    expect(parseViewSpec(null)).toEqual({ error: "a view must be an object" });
    expect(parseViewSpec({ name: "Bad Name" })).toMatchObject({ error: expect.stringContaining("name") });
    expect(parseViewSpec({ filter: { field: "a", op: "like", value: "%" } })).toMatchObject({ error: expect.stringContaining("op must be") });
    expect(parseViewSpec({ filter: { field: "a", op: "eq", value: { $where: 1 } } })).toMatchObject({ error: expect.stringContaining("value must be") });
    expect(parseViewSpec({ group_by: { field: "a", by: "week" } })).toMatchObject({ error: expect.stringContaining("group_by") });
    let deep: unknown = { field: "a", op: "exists" };
    for (let i = 0; i < 12; i++) deep = { not: deep };
    expect(parseViewSpec({ filter: deep })).toEqual({ error: "filter is nested too deeply" });
  });

  it("names an unnamed view `custom`", () => {
    expect(parseViewSpec({})).toEqual({ spec: { name: "custom" } });
  });
});

describe("saved view files", () => {
  it("round-trip through YAML, dates and $values as written", () => {
    const v = spec({ name: "today", description: "Open todos due today", filter: { all: [{ field: "type", op: "eq", value: "todo" }, { field: "due", op: "eq", value: "$today" }, { field: "since", op: "gte", value: "2026-11-01" }] } });
    const text = viewToYaml(v);
    expect(text).toContain("value: 2026-11-01");
    expect(viewFromYaml(text)).toEqual({ spec: v });
    expect(viewPath("today")).toBe(".markbase/views/today.yaml");
  });

  it("says why a file isn't a view", () => {
    expect(viewFromYaml("filter: [unclosed")).toMatchObject({ error: expect.stringContaining("isn't YAML") });
    expect(viewFromYaml("filter: { field: a, op: like }")).toMatchObject({ error: expect.stringContaining("op must be") });
  });
});
