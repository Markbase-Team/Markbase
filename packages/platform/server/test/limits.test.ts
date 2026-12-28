import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FREE_LIMITS } from "@markbase/shared/limits";

// How fast a key may call. The shared count is a fake that several "servers"
// (the module, loaded again) add to, as those of the hosted app do.

let shared = new Map<string, number>();
let down = false;
let lifted: string[] = [];
const rpc = vi.fn(async (_name: string, a: { key: string; what: string; this_minute: number; n: number }) => {
  if (down) return { data: null, error: { message: "no database" } };
  const id = `${a.key} ${a.what} ${a.this_minute}`;
  shared.set(id, (shared.get(id) ?? 0) + a.n);
  return { data: shared.get(id), error: null };
});
const from = () => ({ select: () => ({ returns: async () => ({ data: [{ name: "higher-limits", enabled: false, user_ids: lifted }], error: null }) }) });
vi.mock("../src/supabase", () => ({ supabase: { rpc: (n: string, a: Parameters<typeof rpc>[1]) => rpc(n, a), from } }));

/** One server, with a memory of its own. */
async function aServer() {
  vi.resetModules();
  const { countKeyRequest } = await import("../src/limits");
  // What is left for after the response is done before the next request.
  return async (headers: Headers, key: { id: string; name: string }, owner: string, now: number) => {
    const work: (() => Promise<void>)[] = [];
    const over = await countKeyRequest(headers, key, owner, (w) => work.push(w), now);
    for (const w of work) await w();
    return over;
  };
}

const HOSTED = new Headers({ host: "markbase.so" });
const KEY = { id: "k1", name: "laptop" };
const APP = { id: "k2", name: "Markbase Desktop · 2026-12-28" };
const NOON = 60_000 * 29_000_000;
const { requestsPerMinute: LIMIT, appRequestsPerMinute: APP_LIMIT } = FREE_LIMITS;

async function allowed(count: Awaited<ReturnType<typeof aServer>>, tries: number, key = KEY, headers = HOSTED, at = NOON) {
  let through = 0;
  for (let i = 0; i < tries; i++) if ((await count(headers, key, "u1", at)) === null) through++;
  return through;
}

beforeEach(() => {
  shared = new Map();
  down = false;
  lifted = [];
  rpc.mockClear();
  vi.stubEnv("APP_URL", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("countKeyRequest", () => {
  it("lets a minute's worth through, then says when to try again", async () => {
    const count = await aServer();
    expect(await allowed(count, LIMIT + 5)).toBe(LIMIT);
    expect(await count(HOSTED, KEY, "u1", NOON + 37_200)).toMatchObject({ retryAfter: 23, refusal: { code: "limit", limit: "requests" } });
    expect(await count(HOSTED, KEY, "u1", NOON + 60_000)).toBeNull();
  });

  it("adds every request let through to the shared count, those that arrive together at once", async () => {
    const { countKeyRequest } = await import("../src/limits");
    const work: (() => Promise<void>)[] = [];
    for (let i = 0; i < 3; i++) await countKeyRequest(HOSTED, { id: "k9", name: "laptop" }, "u1", (w) => work.push(w), NOON);
    expect(rpc).not.toHaveBeenCalled();
    await Promise.all(work.map((w) => w()));
    expect(rpc).toHaveBeenCalledOnce();

    const count = await aServer();
    await allowed(count, LIMIT + 5);
    await allowed(count, 2, KEY, HOSTED, NOON + 60_000);
    expect([...shared.values()]).toEqual([3, LIMIT, 2]);
  });

  it("adds what a failed report missed to the next", async () => {
    const count = await aServer();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    down = true;
    await allowed(count, 2);
    down = false;
    await allowed(count, 1);
    expect([...shared.values()]).toEqual([3]);
    quiet.mockRestore();
  });

  it("stops a key whose requests land on several servers", async () => {
    const servers = [await aServer(), await aServer(), await aServer()];
    let through = 0;
    for (let i = 0; i < LIMIT * 2; i++) if ((await servers[i % 3](HOSTED, KEY, "u1", NOON)) === null) through++;
    expect(through).toBeGreaterThanOrEqual(LIMIT);
    expect(through).toBeLessThanOrEqual(LIMIT + 3);
  });

  it("gives the app's own keys more, but not an agent calling through one", async () => {
    const count = await aServer();
    expect(await allowed(count, LIMIT + 50, APP)).toBe(LIMIT + 50);
    const mcp = new Headers({ host: "markbase.so", "x-mcp-request": "1" });
    expect(await allowed(count, LIMIT + 50, APP, mcp)).toBe(LIMIT);
    expect(await allowed(count, APP_LIMIT, APP)).toBe(APP_LIMIT - LIMIT - 50);
  });

  it("lets a key through whose owner's limits are lifted, and everyone when the database is down", async () => {
    lifted = ["u1"];
    expect(await allowed(await aServer(), LIMIT + 20)).toBe(LIMIT + 20);
    lifted = [];
    down = true;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await allowed(await aServer(), LIMIT)).toBe(LIMIT);
    expect(quiet).toHaveBeenCalled();
    quiet.mockRestore();
  });

  it("counts on every instance, and stops a key on the hosted Markbase alone", async () => {
    expect(await allowed(await aServer(), LIMIT + 20, KEY, new Headers({ host: "notes.example.com" }))).toBe(LIMIT + 20);
    expect([...shared.values()]).toEqual([LIMIT + 20]);
  });
});
