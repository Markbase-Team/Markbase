import { beforeEach, describe, expect, it, vi } from "vitest";

// GET /api/v1/me/keys and DELETE /api/v1/me/keys/:id: the person sees and
// removes the account's keys, signed in or through the desktop app's own key.
// An agent's key does neither, and an app's sign-in is in no list. The session
// and the database are faked.

type Row = { id: string; name: string; scopes: string[]; capability: string | null };
let rows: Row[];
const deleted: string[] = [];
let caller: object;
vi.mock("@markbase/server/caller", () => ({ resolveCaller: async () => caller }));
vi.mock("@/lib/supabase/server", () => ({ getCurrentUser: async () => null }));
vi.mock("@markbase/server/supabase", () => {
  const read = { eq: () => read, not: () => read, order: () => read, returns: async () => ({ data: rows, error: null }) };
  return {
    supabase: {
      from: () => ({
        select: () => read,
        delete: () => ({ eq: (_c: string, id: string) => ({ eq: async () => (deleted.push(id), { error: null }) }) }),
      }),
    },
  };
});

const list = await import("../src/app/api/v1/me/keys/route");
const one = await import("../src/app/api/v1/me/keys/[id]/route");
const get = () => list.GET(new Request("http://x/api/v1/me/keys"));
const remove = (id: string) => one.DELETE(new Request(`http://x/api/v1/me/keys/${id}`, { method: "DELETE" }), { params: Promise.resolve({ id }) });
const byKey = (name: string) => ({ ok: true, via: "api_key", ownerId: "u1", key: { name } });

beforeEach(() => {
  caller = { ok: true, via: "session", ownerId: "u1", email: null };
  deleted.length = 0;
  rows = [
    { id: "a", name: "Nightly import", scopes: ["read", "write"], capability: "editor" },
    { id: "b", name: "Claude · 2026-12-20", scopes: ["read", "write"], capability: null },
    { id: "c", name: "Reader", scopes: ["read"], capability: null },
    { id: "d", name: "Markbase Desktop · 2026-12-20", scopes: ["read", "write"], capability: null },
    { id: "e", name: "markbase CLI · 2026-12-20", scopes: ["read", "write"], capability: null },
    { id: "f", name: "markdream · 2026-12-20", scopes: ["read", "write"], capability: null },
  ];
});

describe("the account's keys", () => {
  it("lists keys made by hand and agents' keys with their access, not an app's sign-in", async () => {
    expect(await (await get()).json()).toEqual({
      keys: [
        { id: "a", name: "Nightly import", access: "editor" },
        { id: "b", name: "Claude · 2026-12-20", access: "owner" },
        { id: "c", name: "Reader", access: "viewer" },
      ],
    });
  });

  it("removes one of them, and nothing that is not in the list", async () => {
    expect((await remove("a")).status).toBe(200);
    for (const id of ["d", "somebody-elses"]) expect((await remove(id)).status).toBe(404);
    expect(deleted).toEqual(["a"]);
  });

  it("answers the desktop app, and refuses an agent's key and a stranger", async () => {
    caller = byKey("Markbase Desktop · 2026-12-20");
    expect((await get()).status).toBe(200);
    caller = byKey("Claude · 2026-12-20");
    expect((await get()).status).toBe(403);
    expect((await remove("a")).status).toBe(403);
    caller = { ok: false, error: "Sign in first.", status: 401 };
    expect((await get()).status).toBe(401);
    expect((await remove("a")).status).toBe(401);
    expect(deleted).toEqual([]);
  });
});
