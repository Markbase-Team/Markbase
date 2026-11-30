import { beforeEach, describe, expect, it, vi } from "vitest";

// The account's auth metadata, as the admin API holds it.
interface Meta {
  display_name?: string;
  connect_modal_seen_at?: string;
}
let metadata: Meta = {};
const updates: Meta[] = [];

vi.mock("@markbase/server/supabase", () => ({
  supabase: {
    auth: {
      admin: {
        getUserById: async () => ({
          data: { user: { email: "a@example.com", user_metadata: metadata } },
          error: null,
        }),
        updateUserById: async (_id: string, attrs: { user_metadata: Meta }) => {
          metadata = attrs.user_metadata;
          updates.push(attrs.user_metadata);
          return { data: {}, error: null };
        },
      },
    },
  },
}));

const { getUserProfile, markConnectModalSeen } = await import("../src/server/users");

describe("connect modal seen, per account", () => {
  beforeEach(() => {
    metadata = { display_name: "Ada" };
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
    const first = metadata.connect_modal_seen_at;

    // A second tab, or a retry: nothing is rewritten, the first time stays.
    await markConnectModalSeen("u1");
    expect(updates).toHaveLength(1);
    expect(metadata.connect_modal_seen_at).toBe(first);
  });
});
