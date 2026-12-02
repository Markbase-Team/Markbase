import { beforeEach, describe, expect, it, vi } from "vitest";

// The one reader of public.feature_flags. The table is faked; what is checked
// is which flags come back, and that a database that fails leaves them off.

type Answer = { data: { name: string; enabled: boolean; user_ids: string[] | null }[] | null; error: { message: string } | null };
let answer: Answer = { data: [], error: null };
const tables: string[] = [];

vi.mock("../src/supabase", () => ({
  supabase: {
    from: (table: string) => {
      tables.push(table);
      return { select: () => ({ returns: async () => answer }) };
    },
  },
}));

const { flagOn, flagsFor } = await import("../src/flags");

beforeEach(() => {
  answer = { data: [], error: null };
  tables.length = 0;
});

describe("flagsFor", () => {
  it("answers the flags on for this person, from feature_flags", async () => {
    answer = {
      data: [
        { name: "connections", enabled: false, user_ids: ["u1"] },
        { name: "unknown", enabled: true, user_ids: [] },
      ],
      error: null,
    };
    expect(await flagsFor("u1")).toEqual(["connections"]);
    expect(await flagsFor("u2")).toEqual([]);
    expect(tables).toEqual(["feature_flags", "feature_flags"]);
  });

  it("treats no rows as none", async () => {
    answer = { data: null, error: null };
    expect(await flagsFor("u1")).toEqual([]);
  });

  it("leaves every flag off when the database fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    answer = { data: null, error: { message: "down" } };
    expect(await flagsFor("u1")).toEqual([]);
    expect(log).toHaveBeenCalledWith("[flags] feature_flags:", "down");
    log.mockRestore();
  });
});

describe("flagOn", () => {
  it("says whether one flag is on", async () => {
    answer = { data: [{ name: "connections", enabled: true, user_ids: [] }], error: null };
    expect(await flagOn("connections", "u9")).toBe(true);
    answer = { data: [], error: null };
    expect(await flagOn("connections", "u9")).toBe(false);
  });
});
