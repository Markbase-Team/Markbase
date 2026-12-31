import { beforeEach, describe, expect, it, vi } from "vitest";

const kept = new Map<string, string>();
let down = false;
vi.mock("@markbase/server/supabase", () => ({
  supabase: {
    rpc: async (_: string, { badge_id, badge_code }: { badge_id: string; badge_code: string }) => {
      if (down) return { data: null, error: { message: "down" } };
      if (!kept.has(badge_id)) kept.set(badge_id, badge_code);
      return { data: kept.get(badge_id) === badge_code, error: null };
    },
    from: () => ({
      select: () => ({
        eq: (_: string, id: string) => ({
          maybeSingle: async () => (down ? { data: null, error: { message: "down" } } : { data: kept.has(id) ? { code: kept.get(id) } : null, error: null }),
        }),
      }),
    }),
  },
}));

const { badgeAt, badgeId, shareBossPath } = await import("@/lib/boss-links");
const { badgeOfCode, bossCode, bossPath } = await import("@/lib/boss-code");

const badge = { type: "typo", counts: { typos: 14, sessions: 20 }, quotes: { me: "Send the client our new duck.", ai: "They asked if it bites." } } as const;

describe("the link a badge's owner shares", () => {
  beforeEach(() => {
    kept.clear();
    down = false;
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("is short, whatever the quotes, and opens the same badge", async () => {
    const path = await shareBossPath(badge);
    expect(path).toMatch(/^\/boss\/[0-9A-Za-z]{9}$/);
    expect(await shareBossPath(badge)).toBe(path);
    expect(kept.size).toBe(1);
    expect(await badgeAt(path.slice("/boss/".length))).toEqual(badge);
  });

  it("keeps nothing for a badge whose packed link is short already", async () => {
    const plain = { type: "ghost", counts: { tiny: 301, unread: 288, sessions: 412 } } as const;
    expect(await shareBossPath(plain)).toBe(bossPath(plain));
    expect(kept.size).toBe(0);
  });

  it("is the packed one when the database does not answer, which still opens", async () => {
    down = true;
    expect(await shareBossPath(badge)).toBe(bossPath(badge));
    expect(await badgeAt(bossCode(badge))).toEqual(badge);
    await expect(badgeAt("abcdefgh1")).rejects.toThrow("boss_badges");
  });

  it("opens nothing nobody made", async () => {
    expect(await badgeAt("abcdefgh1")).toBeNull();
    expect(await badgeAt("prompt")).toBeNull();
  });

  it("never looks like a packed code", () => {
    for (let i = 0; i < 200; i++) {
      const id = badgeId(`code ${i}`);
      expect(id).toMatch(/^[0-9A-Za-z]{9}$/);
      expect(badgeOfCode(id)).toBeNull();
    }
  });
});
