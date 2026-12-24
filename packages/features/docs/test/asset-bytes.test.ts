import { beforeEach, describe, expect, it, vi } from "vitest";

// An image that went home with someone who left a team's vault keeps its bytes
// under that vault (docs.assets.stored_in). Nothing may delete them while a row
// anywhere still points at them.

const h = vi.hoisted(() => ({
  rows: [] as { id: string; vault_id: string; path: string; sha256: string; stored_in: string | null }[],
  objects: [] as { name: string; created_at: string }[],
  removed: [] as string[],
}));

vi.mock("@markbase/server/supabase", () => {
  const under = (a: { vault_id: string; stored_in: string | null }) => a.stored_in ?? a.vault_id;
  const table = () => {
    let found = h.rows;
    const query: Record<string, unknown> = {
      select: () => query,
      or: (filter: string) => {
        const vault = /^stored_in\.eq\.([^,]+),and\(stored_in\.is\.null,vault_id\.eq\.\1\)$/.exec(filter)![1];
        found = found.filter((a) => under(a) === vault);
        return query;
      },
      eq: (column: "vault_id" | "path" | "sha256", value: string) => {
        found = found.filter((a) => a[column] === value);
        return query;
      },
      order: () => query,
      maybeSingle: async () => ({ data: found[0] ?? null, error: null }),
      range: async () => ({ data: found, error: null }),
      delete: () => ({
        eq: async (_: string, id: string) => {
          h.rows = h.rows.filter((a) => a.id !== id);
          return { error: null };
        },
      }),
    };
    return query;
  };
  const bucket = {
    list: async () => ({ data: h.objects, error: null }),
    remove: async (keys: string[]) => {
      h.removed.push(...keys);
      return { error: null };
    },
  };
  return { supabase: { schema: () => ({ from: table }), storage: { from: () => bucket } } };
});

import { deleteAsset, orphanAssetObjects } from "../src/server/assets";

const row = (id: string, vault_id: string, stored_in: string | null = null) => ({ id, vault_id, path: "assets/x.png", sha256: "abc", stored_in });

describe("the bytes of an image in two vaults", () => {
  beforeEach(() => {
    h.removed = [];
    h.objects = [{ name: "abc", created_at: "2026-01-01T00:00:00Z" }];
  });

  it("stay when the vault they are under drops its row, and go with the last one", async () => {
    h.rows = [row("1", "team"), row("2", "home", "team")];
    await deleteAsset("team", "assets/x.png");
    expect(h.removed).toEqual([]);
    await deleteAsset("home", "assets/x.png");
    expect(h.removed).toEqual(["team/abc"]);
  });

  it("are not abandoned while a row in another vault points at them", async () => {
    h.rows = [row("2", "home", "team")];
    expect(await orphanAssetObjects("team")).toEqual([]);
    h.rows = [];
    expect(await orphanAssetObjects("team")).toEqual(["team/abc"]);
  });
});
