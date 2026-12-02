import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase, type FakeCall, type FakeResult } from "./helpers/fake-supabase";

// The two stores behind the timeline's outside events: the webhooks a vault
// takes deliveries on, and the events kept per document. The client is a
// fake; what is under test is what each call writes and asks for.

const results: Record<string, FakeResult | ((call: FakeCall) => FakeResult)> = {};
const fake = fakeSupabase(results);
vi.mock("@markbase/server/supabase", () => ({ supabase: fake.supabase }));

const { createWebhook, getWebhook, githubRepositoryOf, listWebhooks, touchWebhook } = await import("../src/server/webhooks");
const { addDocEvents, knownInVault, listDocEvents } = await import("../src/server/doc-events");

const ROW = { id: "w1", vault_id: "v1", owner_id: "u1", source: "github", repository: null, created_at: "2026-11-30T00:00:00Z", last_received_at: null };
const ops = (table: string, n = 0) => fake.calls.filter((c) => c.table === table)[n].ops;
const op = (table: string, name: string, n = 0) => ops(table, n).find((o) => o.op === name);

beforeEach(() => {
  fake.calls.length = 0;
  for (const k of Object.keys(results)) delete results[k];
});

describe("webhooks", () => {
  it("makes a webhook with a fresh secret, kept as it is, for the vault and source", async () => {
    let n = 0;
    results.webhooks = () => (n++ === 0 ? { data: [], error: null } : { data: [ROW], error: null });
    const made = await createWebhook({ vaultId: "v1", ownerId: "u1", source: "github" });
    expect(made.created).toBe(true);
    expect(made.webhook).toEqual(ROW);
    expect(made.secret).toMatch(/^mbw_[A-Za-z0-9_-]{32}$/);
    const inserted = op("webhooks", "insert", 1)!.args[0] as Record<string, unknown>;
    expect(inserted).toEqual({ vault_id: "v1", owner_id: "u1", source: "github", repository: null, secret: made.secret });
    expect(ops("webhooks", 0).map((o) => o.op)).toEqual(["select", "eq", "eq", "maybeSingle"]);
  });

  it("keeps the repository a GitHub webhook is made for", async () => {
    let n = 0;
    results.webhooks = () => (n++ === 0 ? { data: [], error: null } : { data: [{ ...ROW, repository: "acme/api" }], error: null });
    const made = await createWebhook({ vaultId: "v1", ownerId: "u1", source: "github", repository: "acme/api" });
    expect(made.webhook.repository).toBe("acme/api");
    expect((op("webhooks", "insert", 1)!.args[0] as { repository: string }).repository).toBe("acme/api");
  });

  it("gives an existing webhook a new secret instead of a second row, keeping its repository unless one is given", async () => {
    results.webhooks = { data: [ROW], error: null };
    const made = await createWebhook({ vaultId: "v1", ownerId: "u1", source: "github" });
    expect(made.created).toBe(false);
    expect(op("webhooks", "update", 1)!.args[0]).toEqual({ secret: made.secret });
    expect(op("webhooks", "eq", 1)!.args).toEqual(["id", "w1"]);
    const renamed = await createWebhook({ vaultId: "v1", ownerId: "u1", source: "github", repository: "acme/web" });
    expect(op("webhooks", "update", 3)!.args[0]).toEqual({ secret: renamed.secret, repository: "acme/web" });
    await createWebhook({ vaultId: "v1", ownerId: "u1", source: "github", repository: null });
    expect(op("webhooks", "update", 5)!.args[0]).toEqual({ secret: expect.any(String), repository: null });
  });

  it("answers the repository the vault's GitHub connection names, or null", async () => {
    results.webhooks = { data: [{ repository: "acme/api" }], error: null };
    expect(await githubRepositoryOf("v1")).toBe("acme/api");
    expect(ops("webhooks", 0).map((o) => o.op)).toEqual(["select", "eq", "eq", "maybeSingle"]);
    expect(op("webhooks", "eq", 0)!.args).toEqual(["vault_id", "v1"]);
    expect(ops("webhooks", 0)[2].args).toEqual(["source", "github"]);
    results.webhooks = { data: [{ repository: null }], error: null };
    expect(await githubRepositoryOf("v1")).toBeNull();
    results.webhooks = { data: [], error: null };
    expect(await githubRepositoryOf("v1")).toBeNull();
    expect(await githubRepositoryOf(null)).toBeNull();
    expect(fake.calls).toHaveLength(3);
    results.webhooks = { data: null, error: { message: "down" } };
    await expect(githubRepositoryOf("v1")).rejects.toThrow("Couldn't read the vault's GitHub connection: down");
  });

  it("reads one by id with its secret, lists an account's without, and notes a delivery", async () => {
    results.webhooks = { data: [{ ...ROW, secret: "mbw_x" }], error: null };
    expect(await getWebhook("w1")).toEqual({ ...ROW, secret: "mbw_x" });
    expect(op("webhooks", "select")!.args[0]).toContain("secret");
    results.webhooks = { data: [], error: null };
    expect(await getWebhook("w9")).toBeNull();
    results.webhooks = { data: [ROW], error: null };
    expect(await listWebhooks("u1")).toEqual([ROW]);
    expect(ops("webhooks", 2).map((o) => o.op)).toEqual(["select", "eq", "order"]);
    await listWebhooks("u1", "v1");
    expect(ops("webhooks", 3).map((o) => o.op)).toEqual(["select", "eq", "order", "eq"]);
    await touchWebhook("w1");
    const touched = op("webhooks", "update", 4)!.args[0] as { last_received_at: string };
    expect(Date.parse(touched.last_received_at)).toBeGreaterThan(Date.now() - 5000);
  });

  it("says what went wrong, for each call", async () => {
    results.webhooks = { data: null, error: { message: "down" } };
    await expect(createWebhook({ vaultId: "v1", ownerId: "u1", source: "github" })).rejects.toThrow("Couldn't read the vault's webhooks: down");
    await expect(getWebhook("w1")).rejects.toThrow("Couldn't read the webhook: down");
    await expect(listWebhooks("u1")).rejects.toThrow("Couldn't list the webhooks: down");
    await expect(touchWebhook("w1")).rejects.toThrow("Couldn't note the delivery: down");
    let n = 0;
    results.webhooks = () => (n++ === 0 ? { data: [], error: null } : { data: null, error: { message: "full" } });
    await expect(createWebhook({ vaultId: "v1", ownerId: "u1", source: "grafana" })).rejects.toThrow("Couldn't create the webhook: full");
    n = 0;
    results.webhooks = () => (n++ === 0 ? { data: [ROW], error: null } : { data: null, error: { message: "locked" } });
    await expect(createWebhook({ vaultId: "v1", ownerId: "u1", source: "github" })).rejects.toThrow("Couldn't rotate the webhook's secret: locked");
  });
});

describe("doc events", () => {
  const event = { kind: "pr.merged" as const, externalId: "512", at: "2026-11-30T01:40:00.000Z", actorName: "sam", title: "retry", ref: "#512", url: null, fields: {}, files: ["a.ts"], service: null };

  it("keeps events once per document, keyed by the tool's id", async () => {
    results.doc_events = { data: [{ id: "e1" }], error: null };
    const n = await addDocEvents([
      { vaultId: "v1", docId: "d1", source: "github", event, fields: { file: "a.ts" }, linkReason: "covers", linkDetail: "src/**" },
      { vaultId: "v1", docId: "d1", source: "github", event, fields: { file: "a.ts" }, linkReason: "covers", linkDetail: "src/**" },
    ]);
    expect(n).toBe(1);
    const upsert = op("doc_events", "upsert")!;
    expect(upsert.args[1]).toEqual({ onConflict: "doc_id,source,kind,external_id", ignoreDuplicates: true });
    expect((upsert.args[0] as unknown[])[0]).toEqual({
      vault_id: "v1",
      doc_id: "d1",
      source: "github",
      kind: "pr.merged",
      external_id: "512",
      at: event.at,
      actor_name: "sam",
      title: "retry",
      ref: "#512",
      url: null,
      fields: { file: "a.ts" },
      link_reason: "covers",
      link_detail: "src/**",
    });
    expect(await addDocEvents([])).toBe(0);
    expect(fake.calls).toHaveLength(1);
  });

  it("gathers what a vault's events named: every path a change touched, every service an incident was about, each once and sorted", async () => {
    results.doc_events = {
      data: [
        { fields: { files: ["src/b.ts", "src/a.ts"], file: "src/b.ts" } },
        { fields: { file: "docs/runbook.md" } },
        { fields: { service: "web", severity: "sev2" } },
        { fields: { service: "api" } },
        { fields: { service: "api", files: ["src/a.ts"] } },
        { fields: {} },
      ],
      error: null,
    };
    expect(await knownInVault("v1")).toEqual({ paths: ["docs/runbook.md", "src/a.ts", "src/b.ts"], services: ["api", "web"] });
    expect(ops("doc_events").map((o) => o.op)).toEqual(["select", "eq", "order", "limit"]);
    expect(op("doc_events", "eq")!.args).toEqual(["vault_id", "v1"]);
    results.doc_events = { data: null, error: null };
    expect(await knownInVault("v1")).toEqual({ paths: [], services: [] });
    results.doc_events = { data: null, error: { message: "gone" } };
    await expect(knownInVault("v1")).rejects.toThrow("Couldn't read the vault's events: gone");
  });

  it("lists a document's events oldest first, and says when it can't", async () => {
    results.doc_events = { data: [{ id: "e1", kind: "pr.merged" }], error: null };
    expect(await listDocEvents("d1")).toEqual([{ id: "e1", kind: "pr.merged" }]);
    expect(ops("doc_events").map((o) => o.op)).toEqual(["select", "eq", "order"]);
    results.doc_events = { data: null, error: { message: "gone" } };
    await expect(listDocEvents("d1")).rejects.toThrow("Couldn't read the document's events: gone");
    await expect(addDocEvents([{ vaultId: "v1", docId: "d1", source: "github", event, fields: {}, linkReason: "covers", linkDetail: null }])).rejects.toThrow("Couldn't keep the events: gone");
  });
});

describe("confirmations", () => {
  it("records one with its version and reads them back with their ids and versions, oldest first", async () => {
    const { addConfirmation, listConfirmations } = await import("../src/server/confirmations");
    results.doc_confirmations = { data: [{ id: "c1", actor: "human:u1", created_at: "2026-11-30T00:00:00Z", version: 3 }], error: null };
    expect(await addConfirmation({ docId: "d1", userId: "u1", actor: "human:u1", version: 3 })).toEqual({ by: "human:u1", at: "2026-11-30T00:00:00Z" });
    expect(op("doc_confirmations", "insert")!.args[0]).toEqual({ doc_id: "d1", user_id: "u1", actor: "human:u1", version: 3 });
    expect(await listConfirmations("d1")).toEqual([{ id: "c1", by: "human:u1", at: "2026-11-30T00:00:00Z", version: 3 }]);
    expect(ops("doc_confirmations", 1).map((o) => o.op)).toEqual(["select", "eq", "order"]);
    results.doc_confirmations = { data: null, error: null };
    expect(await listConfirmations("d1")).toEqual([]);
    results.doc_confirmations = { data: null, error: { message: "off" } };
    await expect(addConfirmation({ docId: "d1", userId: "u1", actor: "human:u1", version: 0 })).rejects.toThrow("Couldn't record the confirmation: off");
    await expect(listConfirmations("d1")).rejects.toThrow("Couldn't read the document's confirmations: off");
  });
});

describe("empty answers", () => {
  it("read as nothing kept, nothing listed", async () => {
    results.doc_events = { data: null, error: null };
    const event = { kind: "pr.merged" as const, externalId: "1", at: "2026-11-30T01:40:00.000Z", actorName: "s", title: null, ref: null, url: null, fields: {}, files: [], service: null };
    expect(await addDocEvents([{ vaultId: "v1", docId: "d1", source: "github", event, fields: {}, linkReason: "mentions", linkDetail: null }])).toBe(0);
    expect(await listDocEvents("d1")).toEqual([]);
    results.webhooks = { data: null, error: null };
    expect(await listWebhooks("u1")).toEqual([]);
  });
});
