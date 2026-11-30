import { describe, expect, it, vi } from "vitest";

// The invite code is the whole gate of a self-hosted instance, so checking a
// presented code is the one secret compare (@markbase/server/secrets): the
// same answer for a wrong code whether it differs in length or in one byte.

const row = { invite_code: "the-code" };
vi.mock("@markbase/server/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }),
      insert: async () => ({ error: null }),
      update: () => ({ eq: async () => ({ error: null }) }),
    }),
  },
}));
vi.mock("@/lib/instance-url", () => ({ instanceUrl: () => "http://localhost:3000" }));

const { verifyInviteCode } = await import("@/lib/invite");

describe("verifyInviteCode", () => {
  it("admits the current code and nothing else", async () => {
    expect(await verifyInviteCode("the-code")).toBe(true);
    expect(await verifyInviteCode("the-cod3")).toBe(false);
    expect(await verifyInviteCode("the-code-longer")).toBe(false);
    expect(await verifyInviteCode("")).toBe(false);
    expect(await verifyInviteCode(null)).toBe(false);
  });
});
