import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SIGNUP_SOURCE_COOKIE, serializeSource } from "@markbase/shared/analytics/funnel/signup-source";

// A confirmation email is often opened in another browser than the one that
// signed up. The account's source, and the partner it came from, are recorded
// all the same, from what the sign-up kept with the account.

type User = { id: string; created_at: string; user_metadata: { mb_source?: string } };
type Row = { user_id: string; utm_source?: string | null; partner?: string };

let user: User;
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({ auth: { verifyOtp: async () => ({ data: { user }, error: null }) } }),
}));
const rows: Record<string, Row[]> = {};
vi.mock("@markbase/server/supabase", () => ({
  supabase: {
    from: (table: string) => ({
      insert: async (row: Row) => {
        (rows[table] ??= []).push(row);
        return { error: null };
      },
    }),
  },
}));
vi.mock("@markbase/server/analytics/funnel/signup", () => ({ recordSignUp: async () => false }));
vi.mock("@markbase/server/analytics/funnel/events-store", () => ({ recordFunnelEvent: async () => undefined }));

const { GET } = await import("../src/app/auth/callback/route");

const from = (utm_source: string) =>
  serializeSource({
    referrer: "",
    landing_path: `/?utm_source=${utm_source}`,
    utm_source,
    utm_medium: "",
    utm_campaign: "",
    utm_term: "",
    utm_content: "",
    first_seen_at: "2026-12-27T00:00:00.000Z",
  });

function confirm(cookie?: string) {
  const headers = cookie ? { cookie: `${SIGNUP_SOURCE_COOKIE}=${cookie}` } : undefined;
  return GET(new NextRequest("https://markbase.so/auth/callback?next=%2Fdashboard&token_hash=h&type=email", { headers }));
}

beforeEach(() => {
  for (const table of Object.keys(rows)) delete rows[table];
  user = { id: "u1", created_at: new Date().toISOString(), user_metadata: {} };
});

describe("a confirmation link's sign-up source", () => {
  it("is recorded, with its partner, in a browser without the cookie", async () => {
    user.user_metadata = { mb_source: from("hirey") };
    await confirm();
    expect(rows.signup_sources).toMatchObject([{ user_id: "u1", utm_source: "hirey" }]);
    expect(rows.partner_signups).toEqual([{ user_id: "u1", partner: "hirey" }]);
  });

  it("is still the cookie's for an account that kept none", async () => {
    await confirm(from("reddit"));
    expect(rows.signup_sources).toMatchObject([{ user_id: "u1", utm_source: "reddit" }]);
    expect(rows.partner_signups).toBeUndefined();
  });
});
