import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// POST /api/v1/me/embed/session: who is handed a sign-in for the card's frame.
// The caller and Supabase are faked; what is checked is that a refusal comes
// before any sign-in is made.

const seen = vi.hoisted(() => ({ caller: {} as object, need: "", links: 0 }));

vi.mock("@/lib/agent-auth", () => ({
  authenticateAgent: async (_req: Request, need: string) => {
    seen.need = need;
    return seen.caller;
  },
  agentJson: (data: object, status = 200) => Response.json(data, { status }),
  preflight: () => new Response(null, { status: 204 }),
}));
vi.mock("@/lib/instance-url", () => ({ instanceUrl: async () => "https://markbase.test" }));
vi.mock("@/lib/mcp-oauth", () => ({ oauthSecret: () => "a-secret-for-the-test" }));
vi.mock("@markbase/server/supabase", () => ({
  supabase: {
    auth: {
      admin: {
        getUserById: async () => ({ data: { user: { email: "person@markbase.test" } }, error: null }),
        generateLink: async () => {
          seen.links += 1;
          return { data: { properties: { hashed_token: "hashed" } }, error: null };
        },
      },
    },
  },
}));

const { POST } = await import("../src/app/api/v1/me/embed/session/route");

const ask = () => POST(new Request("https://markbase.test/api/v1/me/embed/session", { method: "POST", body: "{}" }));
const withKey = (capability: string | null, scopes = ["read", "write"]) => ({
  ok: true,
  via: "api_key",
  ownerId: "u1",
  key: { id: "k1", capability, scopes },
});

const before = process.env.MARKBASE_EMBED_FRAME_ANCESTORS;
beforeEach(() => {
  process.env.MARKBASE_EMBED_FRAME_ANCESTORS = "claude";
  seen.links = 0;
});
afterEach(() => {
  if (before === undefined) delete process.env.MARKBASE_EMBED_FRAME_ANCESTORS;
  else process.env.MARKBASE_EMBED_FRAME_ANCESTORS = before;
});

describe("POST /me/embed/session", () => {
  it.each([null, "owner"])("hands a key with full access (%s) an address on this instance", async (capability) => {
    seen.caller = withKey(capability);
    const res = await ask();
    expect(res.status).toBe(200);
    expect((await res.json()).url).toMatch(/^https:\/\/markbase\.test\/embed\?code=./);
    expect(seen.need).toBe("write");
    expect(seen.links).toBe(1);
  });

  it.each([
    ["an editor's key", withKey("editor")],
    ["a commenter's key", withKey("commenter")],
    ["a viewer's key", withKey("viewer")],
    ["a read-only key", withKey(null, ["read"])],
    ["a write-only key", withKey(null, ["write"])],
    ["a browser session", { ok: true, via: "session", ownerId: "u1", email: null }],
  ])("refuses %s, and makes no sign-in", async (_who, caller) => {
    seen.caller = caller;
    const res = await ask();
    expect(res.status).toBe(403);
    expect(await res.json()).not.toHaveProperty("url");
    expect(seen.links).toBe(0);
  });

  it("is not there while the embed is off", async () => {
    delete process.env.MARKBASE_EMBED_FRAME_ANCESTORS;
    seen.caller = withKey(null);
    expect((await ask()).status).toBe(404);
    expect(seen.links).toBe(0);
  });
});
