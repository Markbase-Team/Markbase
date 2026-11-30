import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createHmac } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { configureSupabase } from "@markbase/server/supabase";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import type { DocEvent, Timeline } from "@markbase/shared/docs";

// The timeline, end to end, against a real Supabase, with nothing mocked:
// the webhooks a vault's owner makes, deliveries mimicking what GitHub and
// Grafana OnCall send (signed and bearer-tokened the way they do), the links
// those make to the right documents and only those, the timeline that comes
// out, the confirmation that anyone may make, and what the editor is told to
// mark. Runs only when a Supabase is configured (`supabase start`, then
// SUPABASE_URL and SUPABASE_KEY, the SECRET key); skips in plain CI.

const URL = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_KEY;

describe.skipIf(!URL || !KEY)("the timeline, end to end (live)", () => {
  let admin: SupabaseClient;
  let jessie: string;
  let vault: string;
  /** When the documents were made: the tools' times in the mimicked deliveries are moments after it. */
  let T0: number;
  const iso = (ms: number) => new Date(ms).toISOString();
  const made: string[] = [];
  const run = Date.now().toString(36);
  let H: typeof import("../src/handlers");

  const J = () => ({ via: "session", ownerId: jessie, email: `jessie-${run}@example.com` }) as Caller;
  const CLAUDE = () => ({ via: "api_key", ownerId: jessie, key: { id: `key-${run}`, provider: "claude_code", capability: null } }) as Caller;

  type Ep = { handle: (req: Request, params: Record<string, string>) => Promise<Response> };
  async function call(ep: Ep, caller: Caller | null, opts: { id?: string; params?: Record<string, string>; query?: Record<string, string>; body?: unknown; raw?: string; headers?: Record<string, string>; method?: string } = {}) {
    const qs = opts.query ? "?" + new URLSearchParams(opts.query).toString() : "";
    const body = opts.raw ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body));
    const req = new Request(`https://markbase.local/api/v1/x${qs}`, {
      method: opts.method ?? (body === undefined ? "GET" : "POST"),
      headers: { ...(caller ? { [CALLER_HEADER]: serializeCaller(caller) } : {}), "content-type": "application/json", ...(opts.headers ?? {}) },
      body,
    });
    const res = await ep.handle(req, opts.params ?? (opts.id ? { id: opts.id } : {}));
    const text = await res.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
    return { status: res.status, body: parsed as Record<string, any> };
  }

  async function create(title: string, content: string): Promise<string> {
    const { status, body } = await call(H.createDocEndpoint, J(), { body: { title, content, vault_id: vault } });
    expect(status, JSON.stringify(body)).toBe(201);
    made.push(body.doc.id);
    return body.doc.id;
  }
  const timeline = async (id: string, caller: Caller = J()): Promise<Timeline> => {
    const r = await call(H.docTimelineEndpoint, caller, { id });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as unknown as Timeline;
  };
  const kinds = (t: Timeline) => t.events.map((e) => e.kind);
  const find = (t: Timeline, kind: DocEvent["kind"]) => t.events.find((e) => e.kind === kind)!;
  const sleep = (ms = 20) => new Promise((r) => setTimeout(r, ms));

  const RUNBOOK = `---
type: runbook
service: api
covers:
  - src/api/**
---

# API 5xx runbook

1. Check the error-rate dashboard.
2. Roll back the last deploy if the spike started with it.
3. If the spike is still there, check the retry budget in src/api/errors.ts.
`;

  let runbook: string;
  let note: string;
  let billing: string;
  let hooks: { github: { id: string; secret: string }; grafana: { id: string; secret: string } };

  beforeAll(async () => {
    configureSupabase(URL!, KEY!);
    admin = createClient(URL!, KEY!, { auth: { persistSession: false } });
    const { data, error } = await admin.auth.admin.createUser({
      email: `jessie-${run}@example.com`,
      password: `pw-${run}-Aa1!`,
      email_confirm: true,
      user_metadata: { display_name: "Jessie" },
    });
    if (error) throw error;
    jessie = data.user.id;
    H = await import("../src/handlers");
    const v = await admin.schema("docs").from("vaults").insert({ name: `Timeline ${run}`, owner_id: jessie }).select("id").single();
    if (v.error) throw v.error;
    vault = v.data.id;
  }, 30_000);

  afterAll(async () => {
    if (!admin) return;
    if (made.length) await admin.schema("docs").from("documents").delete().in("id", made);
    if (jessie) {
      await admin.from("user_analytics_events").delete().eq("owner_id", jessie);
      await admin.schema("docs").from("vaults").delete().eq("owner_id", jessie);
      await admin.auth.admin.deleteUser(jessie);
    }
  });

  it("1. a document is born with its creation on the timeline, and nobody has checked it", async () => {
    runbook = await create("API 5xx runbook", RUNBOOK);
    note = await create("Meeting notes", "# Notes\n\nNothing about the API.\n");
    billing = await create("Billing runbook", "---\ntype: runbook\nservice: billing\ncovers: src/billing/**\n---\n\n# Billing\n\n1. Check Stripe.\n");
    T0 = Date.now();
    const t = await timeline(runbook);
    expect(kinds(t)).toEqual(["doc.created"]);
    expect(t.events[0].actor).toEqual({ name: "Jessie", agent: false });
    expect(t.last_check).toBeNull();
    expect(t.changes_since).toBe(0);
    expect(t.changed_blocks).toEqual([]);
  });

  it("2. the vault's owner makes a webhook per tool: a URL and a secret, shown once", async () => {
    const gh = await call(H.createWebhookEndpoint, J(), { body: { vault_id: vault, source: "github" } });
    expect(gh.status, JSON.stringify(gh.body)).toBe(201);
    expect(gh.body.url).toBe(`https://markbase.local/api/v1/webhooks/github/${gh.body.id}`);
    expect(gh.body.secret).toMatch(/^mbw_/);
    const gr = await call(H.createWebhookEndpoint, J(), { body: { vault_id: vault, source: "grafana" } });
    expect(gr.status).toBe(201);
    hooks = { github: { id: gh.body.id, secret: gh.body.secret }, grafana: { id: gr.body.id, secret: gr.body.secret } };
    const listed = await call(H.listWebhooksEndpoint, J(), { query: { vault } });
    expect(listed.body.webhooks.map((w: { source: string }) => w.source)).toEqual(["github", "grafana"]);
    expect(listed.body.webhooks[0]).not.toHaveProperty("secret");
    // Asking again rotates the secret; the old one no longer opens the door.
    const again = await call(H.createWebhookEndpoint, J(), { body: { vault_id: vault, source: "github" } });
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(gh.body.id);
    expect(again.body.secret).not.toBe(gh.body.secret);
    const stale = await deliverGithub(push(), gh.body.secret);
    expect(stale.status).toBe(401);
    hooks.github.secret = again.body.secret;
  });

  const push = (over: Record<string, unknown> = {}) =>
    JSON.stringify({
      ref: "refs/heads/main",
      repository: { html_url: "https://github.com/acme/api", default_branch: "main" },
      pusher: { name: "sam" },
      head_commit: { id: "f00ba4", message: "feat(api): retry budget per route (#512)", timestamp: iso(T0 + 100), author: { username: "sam", name: "Sam Lee" }, modified: ["src/api/errors.ts"], added: [], removed: [] },
      commits: [{ id: "f00ba4", message: "feat(api): retry budget per route (#512)", timestamp: iso(T0 + 100), author: { username: "sam" }, modified: ["src/api/errors.ts"], added: [], removed: [] }],
      ...over,
    });
  const deliverGithub = (raw: string, secret: string) =>
    call(H.receiveWebhookEndpoint, null, {
      params: { source: "github", id: hooks.github.id },
      raw,
      headers: { "x-github-event": "push", "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}` },
    });
  const grafana = (type: string, over: Record<string, unknown> = {}) =>
    JSON.stringify({
      event: { type, time: iso(T0 + 300) },
      user: type === "resolve" ? { username: "sam" } : null,
      alert_group: { id: `INC-${run}`, title: "API 5xx spike", created_at: iso(T0 + 300), resolved_at: type === "resolve" ? iso(T0 + 60_300) : null, permalink: "https://g.example/a/1", labels: { severity: "sev1" } },
      alert_payload: { labels: { service: "api" } },
      integration: { name: "Alertmanager" },
      ...over,
    });
  const deliverGrafana = (raw: string, secret = hooks.grafana.secret) =>
    call(H.receiveWebhookEndpoint, null, { params: { source: "grafana", id: hooks.grafana.id }, raw, headers: { authorization: `Bearer ${secret}` } });

  it("3. a merged PR lands on the documents that cover its files, naming the step, and on no other", async () => {
    const res = await deliverGithub(push(), hooks.github.secret);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({ received: 1, linked: 1, kept: 1, documents: [{ id: runbook, kind: "pr.merged", reason: "covers" }] });
    const t = await timeline(runbook);
    expect(kinds(t)).toEqual(["doc.created", "pr.merged"]);
    const pr = find(t, "pr.merged");
    expect(Date.parse(pr.at)).toBe(T0 + 100);
    expect(pr).toMatchObject({
      source: "github",
      actor: { name: "sam", agent: false },
      ref: "#512",
      title: "feat(api): retry budget per route",
      url: "https://github.com/acme/api/pull/512",
      fields: { files: ["src/api/errors.ts"], file: "src/api/errors.ts", step: 3 },
      link: { reason: "covers", detail: "src/api/**" },
    });
    expect(kinds(await timeline(note))).toEqual(["doc.created"]);
    expect(kinds(await timeline(billing))).toEqual(["doc.created"]);
    // The same delivery again is nothing new.
    const again = await deliverGithub(push(), hooks.github.secret);
    expect(again.body).toMatchObject({ received: 1, linked: 1, kept: 0 });
    expect(kinds(await timeline(runbook))).toEqual(["doc.created", "pr.merged"]);
    // A push to a branch, a ping: taken and set aside.
    const branch = await deliverGithub(push({ ref: "refs/heads/feature" }), hooks.github.secret);
    expect(branch.status).toBe(202);
    const wrong = await deliverGithub(push(), "mbw_not-it");
    expect(wrong.status).toBe(401);
  });

  it("4. a commit that only names a file in the text lands by mention, with the step", async () => {
    const plain = push({
      head_commit: { id: "c0ffee1234", message: "chore: tidy", timestamp: iso(T0 + 200), author: { username: "sam" }, modified: ["docs/errors-guide.md"], added: [], removed: [] },
      commits: [{ id: "c0ffee1234", message: "chore: tidy", timestamp: iso(T0 + 200), author: { username: "sam" }, modified: ["docs/errors-guide.md"], added: [], removed: [] }],
    });
    const mentions = await create("Errors guide notes", "# Notes\n\n- See docs/errors-guide.md for the shapes.\n");
    const res = await deliverGithub(plain, hooks.github.secret);
    expect(res.body).toMatchObject({ received: 1, linked: 1, documents: [{ id: mentions, kind: "commit.pushed", reason: "mentions" }] });
    const t = await timeline(mentions);
    expect(find(t, "commit.pushed")).toMatchObject({ ref: "c0ffee1", title: "chore: tidy", fields: { file: "docs/errors-guide.md" }, link: { reason: "mentions", detail: "docs/errors-guide.md" } });
    expect(find(t, "commit.pushed").fields).not.toHaveProperty("step");
  });

  it("5. an incident lands on the service's runbook and on what the agent read while it was open", async () => {
    // What the agent's reads look like in the record, as the API writes them.
    const read = (docId: string, at: string) => ({ owner_id: jessie, actor_kind: "agent", key_id: null, provider: "claude_code", client: "claude", channel: "mcp", action: "docs_readDoc", vault_id: vault, doc_id: docId, outcome: "success", status: 200, created_at: at });
    const { error } = await admin.from("user_analytics_events").insert([read(runbook, iso(T0 + 320)), read(note, iso(T0 + 340)), read(billing, iso(T0 - 3_600_000))]);
    if (error) throw error;
    // The reads are at T0 + 340 ms; the window of an open incident closes at
    // the delivery's own now, so a fast run must let those milliseconds pass.
    await new Promise<void>((r) => setTimeout(r, Math.max(0, T0 + 400 - Date.now())));
    const created = await deliverGrafana(grafana("alert group created"));
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    expect(created.body.documents).toEqual([
      { id: runbook, kind: "incident.triggered", reason: "service" },
      { id: note, kind: "incident.triggered", reason: "read_during" },
    ]);
    const resolved = await deliverGrafana(grafana("resolve"));
    expect(resolved.body.documents.map((d: { id: string; reason: string }) => [d.id, d.reason])).toEqual([
      [runbook, "service"],
      [note, "read_during"],
    ]);
    const t = await timeline(runbook);
    expect(kinds(t)).toEqual(["doc.created", "pr.merged", "incident.triggered", "incident.resolved"]);
    expect(Date.parse(find(t, "incident.triggered").at)).toBe(T0 + 300);
    expect(find(t, "incident.triggered")).toMatchObject({
      source: "grafana",
      actor: { name: "Grafana OnCall", agent: false },
      ref: `INC-${run}`,
      title: "API 5xx spike",
      url: "https://g.example/a/1",
      fields: { service: "api", severity: "sev1", reader: "Jessie's Claude" },
      link: { reason: "service", detail: "api" },
    });
    expect(find(t, "incident.resolved")).toMatchObject({ actor: { name: "sam" }, fields: { duration_s: 60 } });
    expect(find(await timeline(note), "incident.triggered")).toMatchObject({ fields: { reader: "Jessie's Claude" }, link: { reason: "read_during", detail: "Jessie's Claude" } });
    // Billing was read before the incident, and is another service.
    expect(kinds(await timeline(billing))).toEqual(["doc.created"]);
    // Other Grafana events are not the timeline's.
    const ack = await deliverGrafana(grafana("acknowledge"));
    expect(ack.status).toBe(202);
    expect((await deliverGrafana(grafana("resolve"), "mbw_nope")).status).toBe(401);
  });

  it("6. the reader confirms, whoever wrote it; the next changes count and are marked", async () => {
    await sleep();
    const ok = await call(H.verifyDocEndpoint, J(), { id: runbook, method: "POST" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    let t = await timeline(runbook);
    expect(kinds(t)).toEqual(["doc.created", "pr.merged", "incident.triggered", "doc.confirmed", "incident.resolved"]);
    expect(t.last_check).toMatchObject({ name: "Jessie", version: 0 });
    expect(t.changes_since).toBe(0);
    expect(t.changed_blocks).toEqual([]);

    // Claude edits step 2 and sets a property; Jessie's check is now behind.
    await sleep();
    const edit = await call(H.editDocEndpoint, CLAUDE(), { id: runbook, body: { quote: "Roll back the last deploy if the spike started with it.", insert: "Roll back the last deploy if the spike started with it. Rollback takes 4 minutes." } });
    expect(edit.status, JSON.stringify(edit.body)).toBe(200);
    await sleep();
    const prop = await call(H.setPropertyEndpoint, CLAUDE(), { id: runbook, body: { key: "review_by", value: "2026-12-15" } });
    expect(prop.status, JSON.stringify(prop.body)).toBe(200);
    t = await timeline(runbook);
    // The resolution's time is a minute after the trigger, so it comes after the check and the edits.
    expect(kinds(t)).toEqual(["doc.created", "pr.merged", "incident.triggered", "doc.confirmed", "doc.edited", "property.set", "incident.resolved"]);
    const edited = find(t, "doc.edited");
    expect(edited.actor).toEqual({ name: "Jessie's Claude", agent: true });
    expect(edited.title).toBe("changed");
    expect(edited.fields).toMatchObject({ step: 2, added: 1, removed: 1 });
    expect(edited.fields.text).toContain("Rollback takes 4 minutes.");
    expect(find(t, "property.set")).toMatchObject({ actor: { name: "Jessie's Claude", agent: true }, fields: { key: "review_by", value: "2026-12-15" } });
    expect(t.changes_since).toBe(2);
    // Units: the heading, then steps 1, 2, 3: step 2 changed.
    expect(t.changed_blocks).toEqual([2]);

    // The agent that made the change may confirm it too; then nothing is behind.
    await sleep();
    const agentOk = await call(H.verifyDocEndpoint, CLAUDE(), { id: runbook, method: "POST" });
    expect(agentOk.status, JSON.stringify(agentOk.body)).toBe(200);
    t = await timeline(runbook);
    expect(t.last_check).toMatchObject({ name: "Claude" });
    expect(find(t, "doc.confirmed")).toBeTruthy();
    expect(t.events.filter((e) => e.kind === "doc.confirmed")).toHaveLength(2);
    expect(t.changes_since).toBe(0);
    expect(t.changed_blocks).toEqual([]);
  });

  it("7. the timeline is a viewer's to read, and a stranger's to be refused", async () => {
    const stranger = { via: "session", ownerId: "00000000-0000-0000-0000-000000000000", email: "x@example.com" } as Caller;
    expect((await call(H.docTimelineEndpoint, stranger, { id: runbook })).status).toBe(404);
    expect((await call(H.createWebhookEndpoint, stranger, { body: { vault_id: vault, source: "github" } })).status).toBe(404);
  });
});
