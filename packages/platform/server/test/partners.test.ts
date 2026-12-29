import { afterEach, describe, expect, it, vi } from "vitest";
import { serializeSource, type SignupSource } from "@markbase/shared/analytics/funnel/signup-source";

// Accounts a partner sent. The table is faked; what is checked is who gets
// marked, once, and what the account is told it gets.

const tables: string[] = [];
let inserted: object[] = [];
let insertError: { code?: string; message: string } | null = null;
let row: { partner: string } | null = null;
let readError: { message: string } | null = null;

vi.mock("../src/supabase", () => ({
  supabase: {
    from: (table: string) => {
      tables.push(table);
      return {
        insert: async (r: object) => {
          inserted.push(r);
          return { error: insertError };
        },
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: readError }) }) }),
      };
    },
  },
}));

const { partnerFor, recordPartnerSignup } = await import("../src/partners");

const NOW = new Date("2026-12-16T10:00:00Z");
const fresh = { id: "u1", created_at: "2026-12-16T09:59:00Z" };

function cookie(utm_source: string): string {
  const s: SignupSource = {
    referrer: "",
    landing_path: `/?utm_source=${utm_source}`,
    utm_source,
    utm_medium: "",
    utm_campaign: "",
    utm_term: "",
    utm_content: "",
    first_seen_at: NOW.toISOString(),
  };
  return serializeSource(s);
}

afterEach(() => {
  tables.length = 0;
  inserted = [];
  insertError = null;
  row = null;
  readError = null;
  vi.restoreAllMocks();
});

describe("recordPartnerSignup", () => {
  it("marks a new account whose link named a partner", async () => {
    expect(await recordPartnerSignup(fresh, cookie("Hirey"), NOW)).toBe("recorded");
    expect(tables).toEqual(["partner_signups"]);
    expect(inserted).toEqual([{ user_id: "u1", partner: "hirey" }]);
  });

  it("marks one from the partner's link for one place as the partner's", async () => {
    expect(await recordPartnerSignup(fresh, cookie("hirey_x"), NOW)).toBe("recorded");
    expect(await recordPartnerSignup(fresh, cookie("hirey_communities"), NOW)).toBe("recorded");
    expect(inserted.map((r) => (r as { partner: string }).partner)).toEqual(["hirey", "hirey"]);
  });

  it("marks nobody without a partner's tag", async () => {
    expect(await recordPartnerSignup(fresh, cookie("reddit"), NOW)).toBe("no-partner");
    expect(await recordPartnerSignup(fresh, undefined, NOW)).toBe("no-partner");
    expect(await recordPartnerSignup(fresh, "not json", NOW)).toBe("no-partner");
    expect(inserted).toEqual([]);
  });

  it("does not mark an account that existed before the link", async () => {
    expect(await recordPartnerSignup({ id: "u1", created_at: "2026-01-01T00:00:00Z" }, cookie("hirey"), NOW)).toBe("not-new");
    expect(inserted).toEqual([]);
  });

  it("keeps the first mark", async () => {
    insertError = { code: "23505", message: "duplicate key" };
    expect(await recordPartnerSignup(fresh, cookie("hirey"), NOW)).toBe("already");
  });

  it("reports a failure without throwing", async () => {
    insertError = { message: "down" };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await recordPartnerSignup(fresh, cookie("hirey"), NOW)).toBe("failed");
    expect(warn).toHaveBeenCalledWith("[partners] could not mark u1 as hirey: down");
  });

  it("uses the current time by default", async () => {
    expect(await recordPartnerSignup({ id: "u1", created_at: new Date().toISOString() }, cookie("hirey"))).toBe("recorded");
  });
});

describe("partnerFor", () => {
  it("answers the partner and its allowance", async () => {
    row = { partner: "hirey" };
    expect(await partnerFor("u1")).toEqual({ partner: "hirey", requestAllowance: 5000 });
    expect(tables).toEqual(["partner_signups"]);
  });

  it("answers no partner for an account from none, or a partner the code dropped", async () => {
    expect(await partnerFor("u1")).toEqual({ partner: null, requestAllowance: null });
    row = { partner: "gone" };
    expect(await partnerFor("u1")).toEqual({ partner: null, requestAllowance: null });
  });

  it("answers no partner when the database does not answer", async () => {
    row = { partner: "hirey" };
    readError = { message: "down" };
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await partnerFor("u1")).toEqual({ partner: null, requestAllowance: null });
    expect(log).toHaveBeenCalledWith("[partners] partner_signups:", "down");
  });
});
