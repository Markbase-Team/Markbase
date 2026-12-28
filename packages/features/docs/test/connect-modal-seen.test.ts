import { beforeEach, describe, expect, it } from "vitest";
import { vi } from "vitest";

// The account's auth metadata, as the admin API holds it.
interface Meta {
  display_name?: string;
  connect_modal_seen_at?: string;
  dream_intro_answered_at?: string;
}
interface FakeUser {
  email: string;
  created_at?: string;
  user_metadata: Meta | null;
}
let user: FakeUser | null = null;
let readError: { message: string } | null = null;
let writeError: { message: string } | null = null;
const updates: Meta[] = [];

vi.mock("@markbase/server/supabase", () => ({
  supabase: {
    auth: {
      admin: {
        getUserById: async () => ({ data: { user }, error: readError }),
        updateUserById: async (_id: string, attrs: { user_metadata: Meta }) => {
          if (writeError) return { data: {}, error: writeError };
          if (user) user.user_metadata = attrs.user_metadata;
          updates.push(attrs.user_metadata);
          return { data: {}, error: null };
        },
      },
    },
  },
}));

const { awaitsDreamIntro, getUserProfile, markConnectModalSeen, markDreamIntroAnswered } = await import("../src/server/users");

describe("connect modal seen, per account", () => {
  beforeEach(() => {
    user = { email: "a@example.com", user_metadata: { display_name: "Ada" } };
    readError = null;
    writeError = null;
    updates.length = 0;
  });

  it("is unseen until recorded", async () => {
    expect((await getUserProfile("u1")).connect_modal_seen).toBe(false);
  });

  it("records it once, keeping the rest of the metadata", async () => {
    const profile = await markConnectModalSeen("u1");
    expect(profile.connect_modal_seen).toBe(true);
    expect(profile.display_name).toBe("Ada");
    expect(updates).toHaveLength(1);
    const first = user?.user_metadata?.connect_modal_seen_at;

    // A second tab, or a retry: nothing is rewritten, the first time stays.
    await markConnectModalSeen("u1");
    expect(updates).toHaveLength(1);
    expect(user?.user_metadata?.connect_modal_seen_at).toBe(first);
  });

  it("works for an account with no metadata, or none returned", async () => {
    user = { email: "b@example.com", user_metadata: null };
    expect((await getUserProfile("u1")).connect_modal_seen).toBe(false);
    expect((await markConnectModalSeen("u1")).connect_modal_seen).toBe(true);

    user = null;
    expect(await getUserProfile("u1")).toEqual({
      email: null,
      display_name: null,
      fallback_name: null,
      connect_modal_seen: false,
    });
    await markConnectModalSeen("u1");
    expect(updates.at(-1)).toEqual({ connect_modal_seen_at: expect.any(String) });
  });

  it("passes on the admin API's errors", async () => {
    readError = { message: "no such user" };
    await expect(markConnectModalSeen("u1")).rejects.toThrow("no such user");
    await expect(getUserProfile("u1")).rejects.toThrow("no such user");
    readError = null;
    writeError = { message: "rate limited" };
    await expect(markConnectModalSeen("u1")).rejects.toThrow("rate limited");
  });
});

describe("the window about dreams, per account", () => {
  const live = new Date("2027-01-01T00:00:00Z");
  beforeEach(() => {
    user = { email: "a@example.com", created_at: "2026-05-01T00:00:00Z", user_metadata: { display_name: "Ada" } };
    readError = null;
    writeError = null;
    updates.length = 0;
  });

  it("is for an account that was there before dreams, until it answers", async () => {
    expect(await awaitsDreamIntro("u1", live)).toBe(true);
    await markDreamIntroAnswered("u1");
    await markDreamIntroAnswered("u1");
    expect(updates).toEqual([{ display_name: "Ada", dream_intro_answered_at: expect.any(String) }]);
    expect(await awaitsDreamIntro("u1", live)).toBe(false);
  });

  it("is not for one that signed up after", async () => {
    user!.created_at = "2027-01-02T00:00:00Z";
    expect(await awaitsDreamIntro("u1", live)).toBe(false);
  });

  it("says when the account cannot be read", async () => {
    readError = { message: "auth is down" };
    await expect(awaitsDreamIntro("u1", live)).rejects.toThrow("auth is down");
  });
});
