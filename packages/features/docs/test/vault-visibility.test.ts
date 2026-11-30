import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase, type FakeCall, type FakeResult } from "./helpers/fake-supabase";

// Who may read what a vault's connections brought in: its owner, and anyone
// holding a membership on a document inside it. The client is a fake; under
// test is which tables are asked, and what each answer means.

const results: Record<string, FakeResult | ((call: FakeCall) => FakeResult)> = {};
const fake = fakeSupabase(results);
vi.mock("@markbase/server/supabase", () => ({ supabase: fake.supabase }));

const { userCanSeeVault } = await import("../src/server/vaults");

const ops = (table: string, n = 0) => fake.calls.filter((c) => c.table === table)[n].ops;

beforeEach(() => {
  fake.calls.length = 0;
  for (const k of Object.keys(results)) delete results[k];
  results.vaults = { data: [{ id: "v1", owner_id: "owner" }], error: null };
});

describe("userCanSeeVault", () => {
  it("is the owner's, without asking about memberships", async () => {
    expect(await userCanSeeVault("v1", "owner")).toBe(true);
    expect(fake.calls.map((c) => c.table)).toEqual(["vaults"]);
  });

  it("is a member's when one of their documents is in the vault, and nobody else's", async () => {
    results.members = { data: [{ doc_id: "d1" }, { doc_id: "d2" }], error: null };
    results.documents = { data: [{ id: "d2" }], error: null };
    expect(await userCanSeeVault("v1", "member")).toBe(true);
    expect(ops("members").map((o) => o.op)).toEqual(["select", "eq"]);
    expect(ops("documents").map((o) => o.op)).toEqual(["select", "eq", "in", "limit"]);
    expect(ops("documents")[1].args).toEqual(["vault_id", "v1"]);
    expect(ops("documents")[2].args).toEqual(["id", ["d1", "d2"]]);

    results.documents = { data: [], error: null };
    expect(await userCanSeeVault("v1", "member")).toBe(false);
    results.documents = { data: null, error: null };
    expect(await userCanSeeVault("v1", "member")).toBe(false);
    results.members = { data: null, error: null };
    expect(await userCanSeeVault("v1", "stranger")).toBe(false);
    expect(fake.calls.filter((c) => c.table === "documents")).toHaveLength(3);
  });

  it("passes the database's refusal on", async () => {
    results.members = { data: null, error: { message: "down" } };
    await expect(userCanSeeVault("v1", "member")).rejects.toEqual({ message: "down" });
    results.members = { data: [{ doc_id: "d1" }], error: null };
    results.documents = { data: null, error: { message: "off" } };
    await expect(userCanSeeVault("v1", "member")).rejects.toEqual({ message: "off" });
  });
});
