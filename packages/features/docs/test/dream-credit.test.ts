import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PartnerId } from "@markbase/shared/partners";
import type { AccountPlan } from "@markbase/shared/plans";
import { planMonth } from "@markbase/shared/plans";
import type { CreditRun } from "../src/server/dream-runs";

// An account's credit for dreams: given once, for a week from its first dream,
// over all its vaults, and a limit on what all accounts together may cost in a
// day, where there is one.

type Row = CreditRun & { owner_id: string; started_at: string; free: boolean; monthly_documents: number | null; vaults?: { name: string } | null };
let rows: Row[] = [];
let flags: string[] = [];
/** The most one run may spend. */
let limit: number | null = null;
let plan: AccountPlan | null = null;
/** Who sent the account. */
let partner: PartnerId | null = null;

/** The account's vaults, by whether a dream could read something in each, and whether it has yet to be told of dreams. */
let vaults: Record<string, boolean> = {};
let untold = true;

/** docs.dream_runs, as far as these questions go. */
function query() {
  let found = [...rows];
  const q = {
    select: () => q,
    or: () => ((found = found.filter((r) => r.free || r.monthly_documents !== null)), q),
    eq: (column: string, value: unknown) => ((found = found.filter((r) => r[column as keyof Row] === value)), q),
    gt: (_: string, value: string) => ((found = found.filter((r) => r.started_at > value)), q),
    order: (column: "started_at" | "id") => (column === "started_at" && found.sort((a, b) => a.started_at.localeCompare(b.started_at) || a.id.localeCompare(b.id)), q),
    limit: () => q,
    then: (done: (answer: { data: Row[]; error: null }) => void) => done({ data: found, error: null }),
  };
  return q;
}
vi.mock("@markbase/server/supabase", () => ({ supabase: { schema: () => ({ from: query }) } }));
vi.mock("@markbase/server/flags", () => ({ flagsFor: async () => flags }));
vi.mock("@markbase/server/partners", () => ({ partnerFor: async () => ({ partner, requestAllowance: null }) }));
vi.mock("../src/server/dream-limit", () => ({ runLimit: async () => limit }));
vi.mock("@markbase/server/db/plans", () => ({ paidPlanOf: async () => plan }));
vi.mock("../src/server/users", () => ({ awaitsDreamIntro: async () => untold }));
vi.mock("../src/server/vaults", () => ({ listVaultsForUser: async () => Object.keys(vaults).map((id) => ({ id })) }));
vi.mock("../src/server/dream-files", () => ({ hasFilesToDream: async (id: string) => vaults[id] }));

const { allowanceOf, creditLeft, isSecondRun, mayRun, spendingOf } = await import("../src/server/dream-runs");
const creditOf = async (id: string) => (await allowanceOf(id)).credit;

const DAY = 24 * 60 * 60_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const run = (over: Partial<Row> = {}): Row => ({ id: "r1", vault_id: "v1", status: "completed", cost: 0.25, owner_id: "me", free: true, monthly_documents: null, started_at: ago(0.1).toISOString(), ...over });

beforeEach(() => {
  rows = [];
  flags = [];
  vaults = {};
  untold = true;
  partner = null;
  plan = null;
  vi.stubEnv("MARKDREAM_CREDIT", "1");
  vi.stubEnv("MARKDREAM_RATE", "1");
  vi.stubEnv("MARKDREAM_DAILY_LIMIT", "");
  limit = null;
});

describe("what is left of a credit", () => {
  const price = { credit: 1, rate: 1 };
  const left = (...runs: Partial<Row>[]) => creditLeft(price, runs.map(run)).left;

  it("is what the runs did not cost, in whichever vault, and also once a vault is gone", () => {
    expect(left()).toBe(1);
    expect(left({}, { vault_id: "v2" }, { vault_id: null })).toBe(0.25);
    expect(left({ cost: 1.02 })).toBe(0);
  });

  it("counts a run by what is known of its cost, however it ended", () => {
    expect(left({ status: "failed", cost: null })).toBe(1);
    expect(left({ status: "failed", cost: 0.4 })).toBe(0.6);
    expect(left({ status: "stopped", cost: null })).toBe(1);
    expect(left({ status: "running", cost: 0.3, vault_id: null })).toBe(0.7);
    expect(left({ status: "running", cost: null, vault_id: null })).toBe(1);
  });

  it("lasts 7 days from the first dream, and does not begin before one", () => {
    const at = (now: string, ...runs: Partial<Row>[]) => creditLeft(price, runs.map(run), new Date(now));
    const first = { started_at: "2027-02-01T10:00:00Z" };
    expect(at("2027-02-08T09:59:00Z", { started_at: "2027-02-05T10:00:00Z" }, first)).toMatchObject({ state: "open", unused: false, endsAt: new Date("2027-02-08T10:00:00Z") });
    expect(at("2027-02-08T10:00:00Z", first).state).toBe("over");
    // One that is going has begun them too, before anyone knows what it cost.
    expect(at("2027-02-02T10:00:00Z", { ...first, status: "running", cost: null }).unused).toBe(false);
    expect(at("2028-01-01T00:00:00Z")).toMatchObject({ state: "open", unused: true, endsAt: new Date("2028-01-08T00:00:00Z") });
    // One that broke before it cost anything gave them nothing.
    expect(at("2028-01-01T00:00:00Z", { ...first, status: "failed", cost: null }, { ...first, status: "failed", cost: 0 }).unused).toBe(true);
    // Nor did one that ended without an answer from the model.
    expect(at("2028-01-01T00:00:00Z", { ...first, status: "completed", cost: 0 }).unused).toBe(true);
    expect(at("2028-01-01T00:00:00Z", { ...first, status: "failed", cost: 0.1 }).state).toBe("over");
  });
});

it("tells its owner that the days have not begun, until a dream has", async () => {
  vi.stubEnv("MARKDREAM_CREDIT", "25");
  expect(await creditOf("me")).toEqual({ state: "open", left: 25, total: 25, unused: true, ends_at: expect.any(String) });
  rows = [run({ cost: 1 })];
  expect(await creditOf("me")).toEqual({ state: "open", left: 24, total: 25, ends_at: new Date(Date.parse(rows[0].started_at) + 7 * DAY).toISOString() });
});

it("is more for an account that a partner sent, in what they see and what they may spend", async () => {
  partner = "hirey";
  vi.stubEnv("MARKDREAM_CREDIT", "25");
  vi.stubEnv("MARKDREAM_RATE", "5");
  expect(await creditOf("me")).toMatchObject({ left: 50, total: 50, unused: true });
  expect(await mayRun("me")).toEqual({ from: "credit", most: 10, documents: null });
  rows = [run({ cost: 6 })];
  expect(await creditOf("me")).toMatchObject({ state: "open", left: 20, total: 50 });
  rows = [run({ cost: 6, started_at: ago(8).toISOString() })];
  expect((await creditOf("me"))?.state).toBe("over");
  // Where nobody gets a credit, neither do they.
  rows = [];
  vi.stubEnv("MARKDREAM_CREDIT", "0");
  expect(await mayRun("me")).toEqual({ refused: "credit_used" });
});

it("has no limit for a day unless there is one", async () => {
  rows = Array.from({ length: 50 }, (_, i) => run({ id: `r${i}`, owner_id: `other${i}`, cost: 10 }));
  expect(await mayRun("me")).toEqual({ from: "credit", most: 1, documents: null });
});

describe("may an account start a dream", () => {
  it("with what is left, until it is used up or over", async () => {
    expect(await mayRun("me")).toEqual({ from: "credit", most: 1, documents: null });
    rows = [run()];
    expect(await mayRun("me")).toEqual({ from: "credit", most: 0.75, documents: null });
    expect(await creditOf("me")).toEqual({ state: "open", left: 0.75, total: 1, ends_at: new Date(Date.parse(rows[0].started_at) + 7 * DAY).toISOString() });
    // Too little is left to read a document with.
    rows.push(run({ id: "r2", cost: 0.71 }));
    expect(await mayRun("me")).toEqual({ refused: "credit_used" });
    rows = [run({ started_at: ago(8).toISOString() })];
    expect(await mayRun("me")).toEqual({ refused: "credit_over" });
    expect((await creditOf("me"))?.state).toBe("over");
    rows = [];
    vi.stubEnv("MARKDREAM_CREDIT", "0");
    expect(await mayRun("me")).toEqual({ refused: "credit_used" });
  });

  it("charges a run at the rate, and tells the owner nothing of what it cost", async () => {
    vi.stubEnv("MARKDREAM_CREDIT", "6");
    vi.stubEnv("MARKDREAM_RATE", "3");
    expect(await mayRun("me")).toEqual({ from: "credit", most: 2, documents: null });
    rows = [run({ cost: 0.5 })];
    expect(await creditOf("me")).toEqual({ state: "open", left: 4.5, total: 6, ends_at: expect.any(String) });
    expect(await mayRun("me")).toEqual({ from: "credit", most: 1.5, documents: null });
  });

  it("without a limit, for one the flag names", async () => {
    flags = ["unlimited-dreams"];
    rows = [run({ cost: 5 })];
    expect(await mayRun("me")).toEqual({ from: null, most: null, documents: null });
    expect(await creditOf("me")).toBeNull();
  });

  it("one at a time, since a run may spend all that is left", async () => {
    rows = [run({ id: "b", vault_id: "v2", status: "running", cost: null })];
    expect(await mayRun("me")).toEqual({ refused: "other_run_going", vaultId: "v2" });
    // Two that began together: the later one is told.
    rows.unshift(run({ id: "c", vault_id: "v3", status: "running", cost: null, started_at: new Date().toISOString() }));
    expect([await isSecondRun("me", "b"), await isSecondRun("me", "c")]).toEqual([false, true]);
  });

  it("for no more than is left of the day, over all accounts", async () => {
    vi.stubEnv("MARKDREAM_DAILY_LIMIT", "3");
    rows = [run({ id: "a", owner_id: "a", cost: 1.3 })];
    expect(await mayRun("me")).toEqual({ from: "credit", most: 1, documents: null });
    // One that is going, whatever it has cost so far, or was stopped at an unknown cost may cost all it could. One that failed at once cost nothing.
    rows.push(run({ id: "b", owner_id: "b", status: "running", cost: 0.1 }), run({ id: "c", owner_id: "c", status: "failed", cost: null }));
    expect(await mayRun("me")).toEqual({ from: "credit", most: expect.closeTo(0.7), documents: null });
    rows.push(run({ id: "d", owner_id: "d", status: "stopped", cost: null }));
    expect(await mayRun("me")).toEqual({ refused: "too_many_today" });
    // What an agent may cost is less.
    limit = 0.5;
    expect(await mayRun("me")).toEqual({ from: "credit", most: expect.closeTo(0.7), documents: null });
    limit = null;
    rows[1].started_at = ago(1.1).toISOString();
    expect(await mayRun("me")).toEqual({ from: "credit", most: expect.closeTo(0.7), documents: null });
  });
});

describe("what the app shows of a credit", () => {
  it("is what each dream took from it, also in a vault that is gone", async () => {
    vi.stubEnv("MARKDREAM_CREDIT", "6");
    vi.stubEnv("MARKDREAM_RATE", "2");
    rows = [run({ cost: 0.5, vaults: { name: "Work" } }), run({ id: "r2", status: "running", cost: null, vaults: null })];
    const spending = await spendingOf("me");
    expect(spending.credit?.left).toBe(5);
    expect(spending.dreams.map((d) => [d.vault, d.status, d.charged])).toEqual([["Work", "completed", 1], [null, "running", 0]]);
    expect(Object.keys(spending.dreams[0]).sort()).toEqual(["charged", "documents", "id", "started_at", "status", "vault"]);
  });

  it("is nothing for an account with no limit", async () => {
    flags = ["unlimited-dreams"];
    expect(await spendingOf("me")).toEqual({ credit: null, monthly: null, introduce: null, dreams: [] });
  });

  it("names the vaults to offer a dream of, to an account not told yet, while it has a credit and no dream", async () => {
    vaults = { mine: true, empty: false };
    const offered = async () => (await spendingOf("me")).introduce;
    expect(await offered()).toEqual(["mine"]);
    vaults = { empty: false };
    expect(await offered()).toEqual([]);
    untold = false;
    expect(await offered()).toBeNull();
    untold = true;
    rows = [run()];
    expect(await offered()).toBeNull();
    rows = [run({ started_at: ago(8).toISOString() })];
    expect(await offered()).toBeNull();
  });
});

describe("the documents of a plan's month", () => {
  const month = (over: Partial<Row> = {}) => run({ free: false, monthly_documents: 50, ...over });
  /** The dream that began a credit long ago. */
  const first = () => run({ id: "first", started_at: ago(100).toISOString() });
  beforeEach(() => {
    plan = { plan: "pro", people: 1, since: ago(10) };
  });

  it("are what the pricing page says: 200 for Pro, and 300 for each person of a Team, from 2", async () => {
    const total = async () => (await allowanceOf("me")).monthly?.total;
    expect(await total()).toBe(200);
    plan = { plan: "team", people: 1, since: ago(10) };
    expect(await total()).toBe(600);
    plan.people = 5;
    expect(await total()).toBe(1500);
  });

  it("are spent by its runs in any vault this month, and are whole again the next, with nothing carried over", async () => {
    rows = [month(), month({ id: "r2", vault_id: null, monthly_documents: 30 }), month({ id: "old", monthly_documents: 199, started_at: ago(11).toISOString() }), month({ id: "theirs", owner_id: "you" }), first()];
    expect(await allowanceOf("me")).toEqual({ credit: null, monthly: { plan: "pro", left: 120, total: 200, renews_at: planMonth(plan!.since).until.toISOString() } });
    expect(await mayRun("me")).toEqual({ from: "month", most: 1, documents: 120 });
  });

  it("pause dreams when they are used up, and say until when", async () => {
    rows = [month({ monthly_documents: 200 }), first()];
    expect(await mayRun("me")).toEqual({ refused: "month_used", until: planMonth(plan!.since).until.toISOString() });
  });

  it("go before a credit, which goes on once they are used up", async () => {
    rows = [month({ cost: 5 })];
    expect(await mayRun("me")).toMatchObject({ from: "month", documents: 150 });
    expect((await allowanceOf("me")).credit).toMatchObject({ state: "open", left: 1 });
    rows = [month({ monthly_documents: 200, cost: 5 })];
    expect(await mayRun("me")).toEqual({ from: "credit", most: 1, documents: null });
    rows.push(run({ id: "r2", cost: 1 }));
    expect(await mayRun("me")).toMatchObject({ refused: "month_used" });
  });

  it("are for one run at a time, and not held to the day's limit on credits", async () => {
    vi.stubEnv("MARKDREAM_DAILY_LIMIT", "0");
    expect(await mayRun("me")).toMatchObject({ from: "month" });
    rows = [month({ id: "b", vault_id: "v2", status: "running", monthly_documents: 0 })];
    expect(await mayRun("me")).toEqual({ refused: "other_run_going", vaultId: "v2" });
  });

  it("show in Settings with what each dream counted, and nobody with a plan is told of dreams again", async () => {
    vaults = { mine: true };
    rows = [month({ cost: 0.4, vaults: { name: "Work" } }), run({ id: "r2", cost: 0.5, vaults: null })];
    const spending = await spendingOf("me");
    expect(spending.introduce).toBeNull();
    expect(spending.dreams.map((d) => [d.documents, d.charged])).toEqual([[50, 0], [null, 0.5]]);
  });
});
