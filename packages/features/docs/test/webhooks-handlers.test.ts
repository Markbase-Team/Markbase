import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import type { IncomingEvent } from "../src/server/webhook-sources";
import type { NewDocEvent } from "../src/server/doc-events";
import type { WebhookRow } from "../src/server/webhooks";

// The webhook endpoints: making one (the vault's owner, once per source),
// listing them (no secrets), and taking a delivery (public, proven by the
// secret; the events linked and kept). The stores and the resolver are
// mocked; the adapters are real, so a delivery is checked as GitHub or
// Grafana would send it.

const SECRET = "mbw_s3cret";
let hooks: (WebhookRow & { secret: string })[];
let owned: Set<string>;
let vaults: Record<string, { id: string; owner_id: string }>;
let links: Record<string, { docId: string; reason: "covers" | "service"; detail: string | null }[]>;
let kept: NewDocEvent[];
let touched: string[];

vi.mock("../src/server/vaults", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/vaults")>()),
  isInVault: async (vaultId: string, userId: string) => owned.has(`${vaultId}:${userId}`), roleInVault: async (v: { owner_id: string }, userId: string) => (v.owner_id === userId ? "owner" : null), listTeamVaultsOfOthers: async () => [], userOwnsVault: async (vaultId: string, userId: string) => owned.has(`${vaultId}:${userId}`),
  getVault: async (id: string) => vaults[id] ?? null,
}));
vi.mock("../src/server/webhooks", () => ({
  createWebhook: async (input: { vaultId: string; ownerId: string; source: "github" | "grafana"; repository?: string | null }) => {
    const existing = hooks.find((h) => h.vault_id === input.vaultId && h.source === input.source);
    if (existing) {
      if (input.repository !== undefined) existing.repository = input.repository;
      return { webhook: existing, secret: "mbw_new", created: false };
    }
    const webhook = { id: `w${hooks.length + 1}`, vault_id: input.vaultId, owner_id: input.ownerId, source: input.source, repository: input.repository ?? null, created_at: "2026-11-30T00:00:00Z", last_received_at: null, secret: SECRET };
    hooks.push(webhook);
    return { webhook, secret: SECRET, created: true };
  },
  getWebhook: async (id: string) => hooks.find((h) => h.id === id) ?? null,
  listWebhooks: async (ownerId: string, vaultId?: string | null) => hooks.filter((h) => h.owner_id === ownerId && (!vaultId || h.vault_id === vaultId)),
  touchWebhook: async (id: string) => {
    touched.push(id);
  },
}));
vi.mock("../src/server/doc-events", () => ({
  addDocEvents: async (rows: NewDocEvent[]) => {
    kept.push(...rows);
    return rows.length;
  },
  listDocEvents: async () => [],
}));
vi.mock("../src/server/resolve-events", () => ({
  linkEvent: async (event: IncomingEvent) => (links[event.kind] ?? []).map((l) => ({ ...l, fields: { ...event.fields, file: "src/api/errors.ts" } })),
}));
vi.mock("../src/server/members", () => ({ getDocAccess: async () => null, teamDocs: async () => new Set(), setMemberPath: async () => true, removeMember: async () => true }));
vi.mock("../src/server/links", () => ({ getLinkByToken: async () => null }));
vi.mock("@markbase/server/db/agent-sessions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@markbase/server/db/agent-sessions")>()),
  claimAgentSession: async () => null,
}));

const { createWebhookEndpoint, listWebhooksEndpoint, receiveWebhookEndpoint } = await import("../src/handlers/webhooks");

const OWNER: Caller = { via: "session", ownerId: "u1", email: "o@example.com" };
const OTHER: Caller = { via: "session", ownerId: "u2", email: "x@example.com" };
const BASE = "https://markbase.so/api/v1";

function as(caller: Caller, path: string, body?: unknown): Request {
  return new Request(`${BASE}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { [CALLER_HEADER]: serializeCaller(caller), "content-type": "application/json" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}
function deliver(source: string, id: string, body: string, headers: Record<string, string>): Promise<Response> {
  return receiveWebhookEndpoint.handle(new Request(`${BASE}/webhooks/${source}/${id}`, { method: "POST", headers, body }), { source, id });
}
const pushBody = JSON.stringify({
  ref: "refs/heads/main",
  repository: { html_url: "https://github.com/x/y", default_branch: "main" },
  pusher: { name: "sam" },
  head_commit: { id: "abc", message: "feat: retries (#512)", timestamp: "2026-11-30T01:40:00Z", author: { username: "sam" }, modified: ["src/api/errors.ts"] },
  commits: [{ id: "abc", message: "feat: retries (#512)", timestamp: "2026-11-30T01:40:00Z", author: { username: "sam" }, modified: ["src/api/errors.ts"] }],
});
const sign = (body: string, secret = SECRET) => ({ "x-github-event": "push", "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`, "content-type": "application/json" });
const grafanaBody = JSON.stringify({ event: { type: "resolve" }, alert_group: { id: "I1", title: "API 5xx", created_at: "2026-11-30T02:14:00Z", resolved_at: "2026-11-30T02:52:00Z" }, alert_payload: { labels: { service: "api" } } });

beforeEach(() => {
  hooks = [];
  owned = new Set(["a0000000-0000-4000-8000-000000000001:u1"]);
  vaults = { "a0000000-0000-4000-8000-000000000001": { id: "a0000000-0000-4000-8000-000000000001", owner_id: "u1" } };
  links = { "pr.merged": [{ docId: "d1", reason: "covers", detail: "src/api/**" }], "incident.resolved": [{ docId: "d1", reason: "service", detail: "api" }, { docId: "d2", reason: "service", detail: "api" }] };
  kept = [];
  touched = [];
});

describe("docs_createWebhook", () => {
  it("makes the webhook for the vault's owner: the URL to paste, the secret shown once, how to set the tool up", async () => {
    const res = await createWebhookEndpoint.handle(as(OWNER, "/docs/webhooks", { vault_id: "a0000000-0000-4000-8000-000000000001", source: "github" }), {});
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toMatchObject({ id: "w1", source: "github", vault_id: "a0000000-0000-4000-8000-000000000001", repository: null, url: `${BASE}/webhooks/github/w1`, secret: SECRET, created: true });
    expect(body.how).toContain("GitHub");
    const again = await (await createWebhookEndpoint.handle(as(OWNER, "/docs/webhooks", { vault_id: "a0000000-0000-4000-8000-000000000001", source: "github" }), {})).json();
    expect(again).toMatchObject({ id: "w1", secret: "mbw_new", created: false });
  });

  it("takes the repository a GitHub webhook is for, as owner/name however it was pasted, and keeps it across a rotation", async () => {
    const made = await (await createWebhookEndpoint.handle(as(OWNER, "/docs/webhooks", { vault_id: "a0000000-0000-4000-8000-000000000001", source: "github", repository: " https://github.com/acme/api.git/ " }), {})).json();
    expect(made.repository).toBe("acme/api");
    const rotated = await (await createWebhookEndpoint.handle(as(OWNER, "/docs/webhooks", { vault_id: "a0000000-0000-4000-8000-000000000001", source: "github" }), {})).json();
    expect(rotated).toMatchObject({ repository: "acme/api", created: false });
    const changed = await (await createWebhookEndpoint.handle(as(OWNER, "/docs/webhooks", { vault_id: "a0000000-0000-4000-8000-000000000001", source: "github", repository: "acme/web" }), {})).json();
    expect(changed.repository).toBe("acme/web");
    const cleared = await (await createWebhookEndpoint.handle(as(OWNER, "/docs/webhooks", { vault_id: "a0000000-0000-4000-8000-000000000001", source: "github", repository: "" }), {})).json();
    expect(cleared.repository).toBeNull();
    const nulled = await (await createWebhookEndpoint.handle(as(OWNER, "/docs/webhooks", { vault_id: "a0000000-0000-4000-8000-000000000001", source: "github", repository: null }), {})).json();
    expect(nulled.repository).toBeNull();
    const listed = await (await listWebhooksEndpoint.handle(as(OWNER, "/docs/webhooks?vault=a0000000-0000-4000-8000-000000000001"), {})).json();
    expect(listed.webhooks[0].repository).toBeNull();
  });

  it("refuses a repository that isn't owner/name, isn't text, or is given for Grafana", async () => {
    const bad = async (body: object) => (await createWebhookEndpoint.handle(as(OWNER, "/docs/webhooks", body), {})).json();
    expect((await bad({ vault_id: "a0000000-0000-4000-8000-000000000001", source: "github", repository: "acme" })).error).toBe("repository should be owner/name");
    expect((await bad({ vault_id: "a0000000-0000-4000-8000-000000000001", source: "github", repository: "a/b/c" })).error).toBe("repository should be owner/name");
    expect((await bad({ vault_id: "a0000000-0000-4000-8000-000000000001", source: "github", repository: 7 })).error).toContain("should be text");
    expect((await bad({ vault_id: "a0000000-0000-4000-8000-000000000001", source: "grafana", repository: "acme/api" })).error).toBe("repository is for a GitHub webhook");
    expect(hooks).toEqual([]);
  });

  it("refuses a vault that isn't the caller's, an unknown source, and a bad body", async () => {
    expect((await createWebhookEndpoint.handle(as(OTHER, "/docs/webhooks", { vault_id: "a0000000-0000-4000-8000-000000000001", source: "github" }), {})).status).toBe(404);
    const bad = await createWebhookEndpoint.handle(as(OWNER, "/docs/webhooks", { vault_id: "a0000000-0000-4000-8000-000000000001", source: "jira" }), {});
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toContain("github, grafana");
    expect((await createWebhookEndpoint.handle(as(OWNER, "/docs/webhooks", { source: "github" }), {})).status).toBe(400);
    expect((await createWebhookEndpoint.handle(as(OWNER, "/docs/webhooks", "{nope"), {})).status).toBe(400);
    expect(hooks).toEqual([]);
  });
});

describe("docs_listWebhooks", () => {
  it("lists the caller's webhooks without their secrets, by vault when asked", async () => {
    await createWebhookEndpoint.handle(as(OWNER, "/docs/webhooks", { vault_id: "a0000000-0000-4000-8000-000000000001", source: "github" }), {});
    await createWebhookEndpoint.handle(as(OWNER, "/docs/webhooks", { vault_id: "a0000000-0000-4000-8000-000000000001", source: "grafana" }), {});
    const all = await (await listWebhooksEndpoint.handle(as(OWNER, "/docs/webhooks"), {})).json();
    expect(all.webhooks.map((w: { source: string }) => w.source)).toEqual(["github", "grafana"]);
    expect(all.webhooks[0]).not.toHaveProperty("secret");
    expect(all.webhooks[0].url).toBe(`${BASE}/webhooks/github/w1`);
    const none = await (await listWebhooksEndpoint.handle(as(OWNER, "/docs/webhooks?vault=90000000-0000-4000-8000-000000000001"), {})).json();
    expect(none.webhooks).toEqual([]);
    const other = await (await listWebhooksEndpoint.handle(as(OTHER, "/docs/webhooks"), {})).json();
    expect(other.webhooks).toEqual([]);
  });
});

describe("docs_receiveWebhook", () => {
  beforeEach(async () => {
    await createWebhookEndpoint.handle(as(OWNER, "/docs/webhooks", { vault_id: "a0000000-0000-4000-8000-000000000001", source: "github" }), {});
    await createWebhookEndpoint.handle(as(OWNER, "/docs/webhooks", { vault_id: "a0000000-0000-4000-8000-000000000001", source: "grafana" }), {});
  });

  it("takes a signed GitHub push, links it and keeps it, with the tool's own time", async () => {
    const res = await deliver("github", "w1", pushBody, sign(pushBody));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: 1, linked: 1, kept: 1, documents: [{ id: "d1", kind: "pr.merged", reason: "covers" }] });
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ vaultId: "a0000000-0000-4000-8000-000000000001", docId: "d1", source: "github", linkReason: "covers", linkDetail: "src/api/**", fields: { file: "src/api/errors.ts" } });
    expect(kept[0].event).toMatchObject({ kind: "pr.merged", externalId: "512", at: "2026-11-30T01:40:00.000Z", ref: "#512" });
    expect(touched).toEqual(["w1"]);
  });

  it("takes a Grafana resolution with the bearer secret and links every document of the service", async () => {
    const res = await deliver("grafana", "w2", grafanaBody, { authorization: `Bearer ${SECRET}`, "content-type": "application/json" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ received: 1, linked: 2, kept: 2 });
    expect(kept.map((k) => k.docId)).toEqual(["d1", "d2"]);
    expect(kept[0].event.fields.duration_s).toBe(38 * 60);
  });

  it("refuses a delivery that isn't the tool's: wrong secret, no secret", async () => {
    expect((await deliver("github", "w1", pushBody, sign(pushBody, "other"))).status).toBe(401);
    expect((await deliver("grafana", "w2", grafanaBody, { "content-type": "application/json" })).status).toBe(401);
    expect(kept).toEqual([]);
    expect(touched).toEqual([]);
  });

  it("answers 404 for an unknown source or webhook, or a webhook of another source", async () => {
    expect((await deliver("jira", "w1", pushBody, sign(pushBody))).status).toBe(404);
    expect((await deliver("github", "w9", pushBody, sign(pushBody))).status).toBe(404);
    expect((await deliver("grafana", "w1", grafanaBody, { authorization: `Bearer ${SECRET}` })).status).toBe(404);
  });

  it("accepts and sets aside what it doesn't read, and refuses what it can't", async () => {
    const ping = await deliver("github", "w1", pushBody, { ...sign(pushBody), "x-github-event": "ping" });
    expect(ping.status).toBe(202);
    expect((await ping.json()).ignored).toContain("ping");
    expect(touched).toEqual(["w1"]);
    const bad = "not json";
    const res = await deliver("github", "w1", bad, sign(bad));
    expect(res.status).toBe(400);
    expect(kept).toEqual([]);
  });

  it("says when the webhook's vault is gone, and keeps nothing for an event about no document", async () => {
    vaults = {};
    expect((await deliver("github", "w1", pushBody, sign(pushBody))).status).toBe(410);
    vaults = { "a0000000-0000-4000-8000-000000000001": { id: "a0000000-0000-4000-8000-000000000001", owner_id: "u1" } };
    links = {};
    const res = await deliver("github", "w1", pushBody, sign(pushBody));
    expect(await res.json()).toEqual({ received: 1, linked: 0, kept: 0, documents: [] });
  });
});
