import { beforeEach, describe, expect, it, vi } from "vitest";

// The agents connected to an account, from its keys: one entry per agent with
// its latest use, the desktop app's own key and uncollected keys left out (by
// the query), and a key that is no agent's skipped. The table is faked; what
// is checked is the query and what comes back.

type Row = { name: string; provider: string; last_used_at: string | null };
let answer: { data: Row[] | null; error: { message: string } | null } = { data: [], error: null };
const calls: string[] = [];

vi.mock("../src/supabase", () => ({
  supabase: {
    from: (table: string) => {
      calls.push(`from ${table}`);
      const chain = {
        select: (cols: string) => (calls.push(`select ${cols}`), chain),
        eq: (col: string, v: string) => (calls.push(`eq ${col} ${v}`), chain),
        not: (col: string, op: string, v: string | null) => (calls.push(`not ${col} ${op} ${v}`), chain),
        returns: async () => answer,
      };
      return chain;
    },
  },
}));

const { connectedAgents } = await import("../src/api-keys");

beforeEach(() => {
  answer = { data: [], error: null };
  calls.length = 0;
});

describe("connectedAgents", () => {
  it("names each agent once, with the latest use of its keys", async () => {
    answer = {
      data: [
        { name: "ChatGPT · 2026-11-30", provider: "unknown", last_used_at: "2026-11-30T10:00:00Z" },
        { name: "Claude · 2026-11-29", provider: "claude_desktop", last_used_at: "2026-11-29T10:00:00Z" },
        { name: "Claude · 2026-12-01", provider: "unknown", last_used_at: "2026-12-01T10:00:00Z" },
        { name: "markbase CLI · 2026-11-01", provider: "unknown", last_used_at: null },
        { name: "Cursor · 2026-11-02", provider: "cursor", last_used_at: null },
        { name: "Cursor · 2026-11-03", provider: "cursor", last_used_at: "2026-11-03T00:00:00Z" },
        { name: "Cursor · 2026-11-04", provider: "cursor", last_used_at: null },
      ],
      error: null,
    };
    expect(await connectedAgents("u1")).toEqual([
      { agent: "chatgpt", last_used_at: "2026-11-30T10:00:00Z" },
      { agent: "claude", last_used_at: "2026-12-01T10:00:00Z" },
      { agent: "cursor", last_used_at: "2026-11-03T00:00:00Z" },
    ]);
    expect(calls).toEqual([
      "from api_keys",
      "select name, provider, last_used_at",
      "eq owner_id u1",
      "not confirmed_at is null",
      "not name like Markbase Desktop%",
    ]);
  });

  it("is empty with no keys, and throws what the database says", async () => {
    answer = { data: null, error: null };
    expect(await connectedAgents("u1")).toEqual([]);
    answer = { data: null, error: { message: "down" } };
    await expect(connectedAgents("u1")).rejects.toEqual({ message: "down" });
  });
});
