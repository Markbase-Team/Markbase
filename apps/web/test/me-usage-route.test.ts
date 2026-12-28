import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MeUsage } from "@markbase/shared/account-keys";

// GET /api/v1/me/usage: the requests of an account's keys by day and by key,
// for the person alone. The session and the database are faked; the database
// answers at most 1,000 rows at once, as the real one does.

type Row = { day: string; key_id: string; used: number };
let rows: Row[];
let asked: unknown[][];
let caller: object;
vi.mock("@markbase/server/caller", () => ({ resolveCaller: async () => caller }));
vi.mock("@/lib/supabase/server", () => ({ getCurrentUser: async () => null }));
vi.mock("@markbase/server/supabase", () => {
  let span = [0, 0];
  const read = {
    eq: (...a: unknown[]) => (asked.push(a), read),
    gte: (...a: unknown[]) => (asked.push(a), read),
    order: () => read,
    range: (from: number, to: number) => ((span = [from, Math.min(to, from + 999)]), read),
    returns: async () => ({ data: rows.slice(span[0], span[1] + 1), error: null }),
  };
  return { supabase: { from: () => ({ select: () => read }) } };
});

const { GET } = await import("../src/app/api/v1/me/usage/route");
const get = () => GET(new Request("http://x/api/v1/me/usage"));

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2027-03-01T10:00:00Z"), toFake: ["Date"] });
  caller = { ok: true, via: "session", ownerId: "u1", email: null };
  asked = [];
  rows = [
    { day: "2027-01-31", key_id: "a", used: 5 },
    { day: "2027-03-01", key_id: "a", used: 2 },
    { day: "2027-03-01", key_id: "removed", used: 40 },
  ];
});

describe("an account's API usage", () => {
  it("adds up the last 30 days by day and by key, days without a call included", async () => {
    const body: MeUsage = await (await get()).json();
    expect(asked).toEqual([["owner_id", "u1"], ["day", "2027-01-31"]]);
    expect(body.days).toHaveLength(30);
    expect(body.days[0]).toEqual({ day: "2027-01-31", calls: 5 });
    expect(body.days[1]).toEqual({ day: "2027-02-01", calls: 0 });
    expect(body.days.at(-1)).toEqual({ day: "2027-03-01", calls: 42 });
    expect(body.keys).toEqual({ a: 7, removed: 40 });
  });

  it("reads past the rows the database answers at once", async () => {
    rows = Array.from({ length: 2_300 }, (_, i) => ({ day: "2027-02-10", key_id: `k${i}`, used: 1 }));
    const body: MeUsage = await (await get()).json();
    expect(body.days.reduce((sum, d) => sum + d.calls, 0)).toBe(2_300);
  });

  it("answers the desktop app, and refuses an agent's key and a stranger", async () => {
    caller = { ok: true, via: "api_key", ownerId: "u1", key: { name: "Markbase Desktop · 2026-12-20" } };
    expect((await get()).status).toBe(200);
    caller = { ok: true, via: "api_key", ownerId: "u1", key: { name: "Claude · 2026-12-20" } };
    expect((await get()).status).toBe(403);
    caller = { ok: false, error: "Sign in first.", status: 401 };
    expect((await get()).status).toBe(401);
  });
});
