import { describe, it, expect, vi } from "vitest";
import { ApiCrdtTransport, CrdtChangesFeed, bearerCrdtRequest, type CrdtRequest } from "../../src/docs/crdt-api";
import { bytesToBase64 } from "../../src/docs/crdt-supabase";

// The client half of the stage-2 transport, against a scripted API. What the
// daemon relies on: that a save lands, that a failure is retried when it is the
// server's and reported when it is ours, and that an edit made elsewhere reaches
// a subscriber through the poll — and that its own save does not.

const bytes = (...b: number[]) => new Uint8Array(b);

interface Call {
  method: string;
  path: string;
  body?: string;
  keepalive?: boolean;
}

/** A fake API: a cloud of snapshots with versions, a change log, and a script of failures. */
class FakeApi {
  readonly calls: Call[] = [];
  readonly cloud = new Map<string, { state: Uint8Array; version: number; at: number }>();
  /** Status to answer the next N matching requests with, instead of the real thing. */
  readonly failNext: Array<{ match: RegExp; status: number }> = [];
  clock = 1000;

  bump(docId: string, state: Uint8Array): void {
    const prev = this.cloud.get(docId);
    this.cloud.set(docId, { state, version: (prev?.version ?? 0) + 1, at: ++this.clock });
  }

  request: CrdtRequest = async (path, init = {}) => {
    const method = init.method ?? "GET";
    this.calls.push({ method, path, body: init.body, ...(init.keepalive && { keepalive: true }) });
    const fail = this.failNext.findIndex((f) => f.match.test(path));
    if (fail >= 0) {
      const [f] = this.failNext.splice(fail, 1);
      return new Response("nope", { status: f.status });
    }
    const url = new URL(path, "http://api.test");
    if (url.pathname === "/api/v1/docs/crdt/changes") {
      const since = url.searchParams.get("since");
      if (!since) return Response.json({ cursor: String(this.clock), changes: [] });
      const from = Number(since);
      const rows = [...this.cloud.entries()]
        .filter(([, v]) => v.at > from)
        .sort((a, b) => a[1].at - b[1].at);
      return Response.json({
        cursor: rows.length ? String(rows[rows.length - 1][1].at) : since,
        changes: rows.map(([doc_id, v]) => ({ doc_id, version: v.version })),
      });
    }
    const m = url.pathname.match(/^\/api\/v1\/docs\/([^/]+)\/crdt$/);
    if (!m) return new Response("not found", { status: 404 });
    const docId = m[1];
    if (method === "POST") {
      const { state } = JSON.parse(init.body ?? "{}") as { state: string };
      this.bump(docId, Uint8Array.from(atob(state), (c) => c.charCodeAt(0)));
      return Response.json({ version: this.cloud.get(docId)!.version });
    }
    const row = this.cloud.get(docId);
    if (!row) return Response.json({ state: null, version: 0 });
    const after = url.searchParams.get("after");
    if (after !== null && Number(after) >= row.version) {
      return Response.json({ version: row.version, unchanged: true });
    }
    return Response.json({ state: bytesToBase64(row.state), version: row.version });
  };
}

describe("ApiCrdtTransport store", () => {
  it("loads null for a document the cloud has no snapshot for, and the state otherwise", async () => {
    const api = new FakeApi();
    const t = new ApiCrdtTransport(api.request);
    expect(await t.store.load("d1")).toBeNull();
    api.bump("d1", bytes(1, 2, 3));
    expect(await t.store.load("d1")).toEqual(bytes(1, 2, 3));
    t.close();
  });

  it("saves through POST and the cloud holds it", async () => {
    const api = new FakeApi();
    const t = new ApiCrdtTransport(api.request);
    await t.store.save("d1", bytes(9, 9));
    expect(api.cloud.get("d1")?.state).toEqual(bytes(9, 9));
    expect(api.calls.filter((c) => c.method === "POST")).toHaveLength(1);
    t.close();
  });

  it("retries a save the server could not take, and reports one it refused", async () => {
    const api = new FakeApi();
    const retries: number[] = [];
    const t = new ApiCrdtTransport(api.request, { onRetry: (n) => retries.push(n) });
    // A 503 is the server's problem: tried again, and it lands.
    api.failNext.push({ match: /\/d1\/crdt$/, status: 503 });
    await t.store.save("d1", bytes(1));
    expect(api.cloud.get("d1")?.state).toEqual(bytes(1));
    expect(retries).toEqual([1]);
    // A 403 is ours: said at once, never retried.
    api.failNext.push({ match: /\/d2\/crdt$/, status: 403 });
    await expect(t.store.save("d2", bytes(1))).rejects.toThrow(/403/);
    expect(api.calls.filter((c) => c.path.includes("/d2/crdt"))).toHaveLength(1);
    t.close();
  });
});

describe("ApiCrdtTransport: the save of a page that is going", () => {
  it("outlives the page when it is small enough for a browser to allow it", async () => {
    const api = new FakeApi();
    const t = new ApiCrdtTransport(api.request);
    await t.store.save("d1", bytes(1));
    await t.store.saveLeaving!("d1", bytes(2));
    await t.store.saveLeaving!("d1", new Uint8Array(60_000));
    expect(api.calls.map((c) => c.keepalive)).toEqual([undefined, true, undefined]);
    t.close();
  });
});

describe("ApiCrdtTransport pub/sub (the change feed)", () => {
  it("delivers a snapshot that changed elsewhere, and not one it saved itself", async () => {
    const api = new FakeApi();
    const t = new ApiCrdtTransport(api.request, { pollMs: 60_000 });
    api.bump("d1", bytes(1));
    await t.store.load("d1");
    const got: Uint8Array[] = [];
    t.pubsub.subscribe("d1", (u) => got.push(u));

    // Our own save: the feed reports it, the poll skips it.
    await t.store.save("d1", bytes(2));
    await t.poll();
    expect(got).toEqual([]);

    // Someone else's save: fetched and handed over.
    api.bump("d1", bytes(3));
    await t.poll();
    expect(got).toEqual([bytes(3)]);

    // Nothing new: nothing fetched.
    const fetches = api.calls.filter((c) => c.method === "GET" && /\/d1\/crdt$/.test(c.path)).length;
    await t.poll();
    expect(api.calls.filter((c) => c.method === "GET" && /\/d1\/crdt$/.test(c.path)).length).toBe(fetches);
    t.close();
  });

  it("establishes the cursor before the first load, so nothing slips between them", async () => {
    const api = new FakeApi();
    const t = new ApiCrdtTransport(api.request, { pollMs: 60_000 });
    api.bump("d1", bytes(1));
    await t.store.load("d1");
    const [first] = api.calls;
    expect(first.path).toMatch(/\/docs\/crdt\/changes$/); // the cursor, with no `since`
    t.close();
  });

  it("ignores changes to documents nobody here subscribed to", async () => {
    const api = new FakeApi();
    const t = new ApiCrdtTransport(api.request, { pollMs: 60_000 });
    await t.store.load("d1");
    const got: Uint8Array[] = [];
    t.pubsub.subscribe("d1", (u) => got.push(u));
    api.bump("other", bytes(7));
    await t.poll();
    expect(got).toEqual([]);
    expect(api.calls.some((c) => c.path.includes("/other/crdt"))).toBe(false);
    t.close();
  });

  it("scopes the feed to the vault it was given", async () => {
    const api = new FakeApi();
    const t = new ApiCrdtTransport(api.request, { vaultId: "v9", pollMs: 60_000 });
    await t.store.load("d1");
    expect(api.calls[0].path).toContain("vault=v9");
    t.close();
  });

  it("scopes the feed to the shared documents for a Shared Vault, and not to a vault as well", async () => {
    const api = new FakeApi();
    const t = new ApiCrdtTransport(api.request, { scope: "shared", pollMs: 60_000 });
    await t.store.load("d1");
    expect(api.calls[0].path).toContain("scope=shared");
    expect(api.calls[0].path).not.toContain("vault=");
    t.close();
    expect(() => new ApiCrdtTransport(api.request, { scope: "shared", vaultId: "v9" })).toThrow(
      /one vault or to the shared/
    );
  });

  it("a poll that fails is reported and does not stop the next one", async () => {
    const api = new FakeApi();
    const log = vi.fn();
    const t = new ApiCrdtTransport(api.request, { pollMs: 60_000, log });
    await t.store.load("d1");
    const got: Uint8Array[] = [];
    t.pubsub.subscribe("d1", (u) => got.push(u));
    api.failNext.push({ match: /changes/, status: 500 });
    await t.poll();
    expect(log).toHaveBeenCalledWith(expect.stringContaining("500"));
    api.bump("d1", bytes(5));
    await t.poll();
    expect(got).toEqual([bytes(5)]);
    t.close();
  });

  it("per-document mode asks each subscribed document with `after`, for a caller with no account", async () => {
    const api = new FakeApi();
    const t = new ApiCrdtTransport(api.request, { perDoc: true, pollMs: 60_000 });
    api.bump("d1", bytes(1));
    await t.store.load("d1");
    expect(api.calls.some((c) => c.path.includes("/changes"))).toBe(false);
    const got: Uint8Array[] = [];
    t.pubsub.subscribe("d1", (u) => got.push(u));
    await t.poll();
    expect(got).toEqual([]);
    expect(api.calls.at(-1)?.path).toBe("/api/v1/docs/d1/crdt?after=1");
    api.bump("d1", bytes(2));
    await t.poll();
    expect(got).toEqual([bytes(2)]);
    t.close();
  });

  it("stops polling once the last subscriber leaves", async () => {
    const api = new FakeApi();
    const t = new ApiCrdtTransport(api.request, { pollMs: 5 });
    await t.store.load("d1");
    const off = t.pubsub.subscribe("d1", () => {});
    await new Promise((r) => setTimeout(r, 30));
    const polled = api.calls.filter((c) => c.path.includes("since=")).length;
    expect(polled).toBeGreaterThan(0);
    off();
    await new Promise((r) => setTimeout(r, 30));
    expect(api.calls.filter((c) => c.path.includes("since=")).length).toBe(polled);
    t.close();
  });
});

describe("CrdtChangesFeed (one feed for a process)", () => {
  const changesAsks = (api: FakeApi) => api.calls.filter((c) => /\/docs\/crdt\/changes/.test(c.path));

  it("asks what moved once for every transport on it, and each hears of its own documents", async () => {
    const api = new FakeApi();
    const feed = new CrdtChangesFeed(api.request, { pollMs: 60_000 });
    const a = new ApiCrdtTransport(api.request, { feed });
    const b = new ApiCrdtTransport(api.request, { feed });
    api.bump("d1", bytes(1));
    api.bump("d2", bytes(1));
    await a.store.load("d1");
    await b.store.load("d2");
    const gotA: Uint8Array[] = [];
    const gotB: Uint8Array[] = [];
    a.pubsub.subscribe("d1", (u) => gotA.push(u));
    b.pubsub.subscribe("d2", (u) => gotB.push(u));

    api.bump("d1", bytes(2));
    api.bump("d2", bytes(3));
    const before = changesAsks(api).length;
    await feed.poll();
    expect(changesAsks(api).length - before).toBe(1);
    // Unscoped: one ask covers every vault and what is shared.
    expect(changesAsks(api).every((c) => !/vault=|scope=/.test(c.path))).toBe(true);
    expect([gotA, gotB]).toEqual([[bytes(2)], [bytes(3)]]);
    a.close();
    b.close();
    feed.close();
  });

  it("one transport failing to fetch does not keep another from its document", async () => {
    const api = new FakeApi();
    const logs: string[] = [];
    const feed = new CrdtChangesFeed(api.request, { pollMs: 60_000, log: (m) => logs.push(m) });
    const a = new ApiCrdtTransport(api.request, { feed });
    const b = new ApiCrdtTransport(api.request, { feed });
    api.bump("d1", bytes(1));
    api.bump("d2", bytes(1));
    await a.store.load("d1");
    await b.store.load("d2");
    const gotB: Uint8Array[] = [];
    a.pubsub.subscribe("d1", () => {});
    b.pubsub.subscribe("d2", (u) => gotB.push(u));
    api.bump("d1", bytes(2));
    api.bump("d2", bytes(3));
    api.failNext.push({ match: /\/d1\/crdt$/, status: 500 });
    await feed.poll();
    expect(gotB).toEqual([bytes(3)]);
    expect(logs.join("\n")).toMatch(/poll failed/);
    a.close();
    b.close();
    feed.close();
  });

  it("a transport that closed hears nothing more", async () => {
    const api = new FakeApi();
    const feed = new CrdtChangesFeed(api.request, { pollMs: 60_000 });
    const a = new ApiCrdtTransport(api.request, { feed });
    api.bump("d1", bytes(1));
    await a.store.load("d1");
    const got: Uint8Array[] = [];
    a.pubsub.subscribe("d1", (u) => got.push(u));
    a.close();
    api.bump("d1", bytes(2));
    await feed.poll();
    expect(got).toEqual([]);
    feed.close();
  });

  it("refuses a feed together with per-document polling", () => {
    const api = new FakeApi();
    const feed = new CrdtChangesFeed(api.request);
    expect(() => new ApiCrdtTransport(api.request, { feed, perDoc: true })).toThrow(/not both/);
  });
});

describe("bearerCrdtRequest", () => {
  it("prefixes the app URL and attaches the key it reads at call time", async () => {
    const seen: Array<{ url: string; auth: string | undefined }> = [];
    let key: string | null = null;
    const request = bearerCrdtRequest(
      "https://markbase.so/",
      () => key,
      async (url, init) => {
        seen.push({ url, auth: (init.headers as Record<string, string>).Authorization });
        return new Response("{}");
      }
    );
    await request("/api/v1/docs/d1/crdt");
    key = "jsk_abc";
    await request("/api/v1/docs/d1/crdt", { method: "POST", body: "{}" });
    expect(seen).toEqual([
      { url: "https://markbase.so/api/v1/docs/d1/crdt", auth: undefined },
      { url: "https://markbase.so/api/v1/docs/d1/crdt", auth: "Bearer jsk_abc" },
    ]);
  });
});

describe("changing the pace of asking (sync nudges)", () => {
  const changesAsks = (api: FakeApi) => api.calls.filter((c) => /\/docs\/crdt\/changes/.test(c.path)).length;

  it("a feed asks at the new pace from now on, and back at the default when told", async () => {
    vi.useFakeTimers();
    try {
      const api = new FakeApi();
      const feed = new CrdtChangesFeed(api.request, { pollMs: 1_000 });
      const t = new ApiCrdtTransport(api.request, { feed });
      api.bump("d1", bytes(1));
      await t.store.load("d1");
      t.pubsub.subscribe("d1", () => undefined);
      const start = changesAsks(api);
      await vi.advanceTimersByTimeAsync(3_000);
      const atDefault = changesAsks(api) - start;
      expect(atDefault).toBeGreaterThanOrEqual(2);

      // Through the transport, which hands it to the shared feed.
      t.setPollMs(60_000);
      const slowed = changesAsks(api);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(changesAsks(api) - slowed).toBe(0);

      feed.setPollMs(null);
      const restored = changesAsks(api);
      await vi.advanceTimersByTimeAsync(2_500);
      expect(changesAsks(api) - restored).toBeGreaterThanOrEqual(2);
      t.close();
      feed.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a transport polling on its own slows down too, and still asks at once when told to", async () => {
    vi.useFakeTimers();
    try {
      const api = new FakeApi();
      const t = new ApiCrdtTransport(api.request, { pollMs: 1_000 });
      api.bump("d1", bytes(1));
      await t.store.load("d1");
      t.pubsub.subscribe("d1", () => undefined);
      t.setPollMs(60_000);
      const before = changesAsks(api);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(changesAsks(api) - before).toBe(0);
      await t.poll();
      expect(changesAsks(api) - before).toBe(1);
      t.close();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("ApiCrdtTransport: a save that lands on top of someone else's edit", () => {
  it("still hears of that edit, though its own save has the newer version", async () => {
    const api = new FakeApi();
    api.bump("d1", bytes(1));
    const t = new ApiCrdtTransport(api.request);
    await t.store.load("d1");
    const heard: Uint8Array[] = [];
    t.pubsub.subscribe("d1", (u) => heard.push(u));
    api.bump("d1", bytes(2)); // theirs, not heard of yet
    await t.store.save("d1", bytes(3)); // ours, merged with it
    await t.poll();
    expect(heard).toHaveLength(1);
    await t.poll();
    expect(heard).toHaveLength(1);
    t.close();
  });

  it("loadNewer answers null when there is nothing newer, and the snapshot when there is", async () => {
    const api = new FakeApi();
    api.bump("d1", bytes(1));
    const t = new ApiCrdtTransport(api.request);
    await t.store.load("d1");
    expect(await t.store.loadNewer!("d1")).toBeNull();
    api.bump("d1", bytes(2));
    expect(await t.store.loadNewer!("d1")).toEqual(bytes(2));
    expect(await t.store.loadNewer!("d1")).toBeNull();
    t.close();
  });
});
