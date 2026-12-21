import { beforeEach, describe, expect, it, vi } from "vitest";

// Disconnecting an agent: every key agentOfKey gives to it is deleted (the
// desktop app's own key left out by the query), scoped to the owner, and
// nothing is deleted when it holds none. The table is faked.

type Row = { id: string; name: string; provider: string };
let rows: { data: Row[] | null; error: { message: string } | null } = { data: [], error: null };
let deleteError: { message: string } | null = null;
const calls: string[] = [];
const forget = vi.fn();

vi.mock("../src/supabase", () => ({
  supabase: {
    from: (table: string) => {
      calls.push(`from ${table}`);
      const chain = {
        select: (cols: string) => (calls.push(`select ${cols}`), chain),
        delete: () => (calls.push("delete"), chain),
        eq: (col: string, v: string) => (calls.push(`eq ${col} ${v}`), chain),
        not: (col: string, op: string, v: string) => (calls.push(`not ${col} ${op} ${v}`), chain),
        in: async (col: string, v: string[]) => (calls.push(`in ${col} ${v.join(",")}`), { error: deleteError }),
        returns: async () => rows,
      };
      return chain;
    },
  },
}));

const keys = await import("../src/api-keys");

beforeEach(() => {
  rows = { data: [], error: null };
  deleteError = null;
  calls.length = 0;
  forget.mockClear();
});

describe("disconnectAgent", () => {
  it("deletes every key of that agent, and only the owner's", async () => {
    rows = {
      data: [
        { id: "k1", name: "ChatGPT · 2026-12-09", provider: "unknown" },
        { id: "k2", name: "Codex · 2026-12-10", provider: "codex" },
        { id: "k3", name: "OpenAI · 2026-12-11", provider: "unknown" },
      ],
      error: null,
    };
    expect(await keys.disconnectAgent("u1", "chatgpt")).toBe(2);
    expect(calls).toEqual([
      "from api_keys",
      "select id, name, provider",
      "eq owner_id u1",
      "not name like Markbase Desktop%",
      "from api_keys",
      "delete",
      "eq owner_id u1",
      "in id k1,k3",
    ]);
  });

  it("deletes nothing when the agent holds no key", async () => {
    rows = { data: [{ id: "k2", name: "Codex · 2026-12-10", provider: "codex" }], error: null };
    expect(await keys.disconnectAgent("u1", "cursor")).toBe(0);
    expect(calls).not.toContain("delete");
    rows = { data: null, error: null };
    expect(await keys.disconnectAgent("u1", "cursor")).toBe(0);
  });

  it("throws when the table refuses the read or the delete", async () => {
    rows = { data: null, error: { message: "read failed" } };
    await expect(keys.disconnectAgent("u1", "codex")).rejects.toEqual({ message: "read failed" });
    rows = { data: [{ id: "k2", name: "Codex", provider: "codex" }], error: null };
    deleteError = { message: "delete failed" };
    await expect(keys.disconnectAgent("u1", "codex")).rejects.toEqual({ message: "delete failed" });
  });
});
