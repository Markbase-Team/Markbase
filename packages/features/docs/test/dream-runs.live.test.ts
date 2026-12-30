import { getMarkdown, revisionsOf, setMarkdown } from "@markbase/shared/docs";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { configureSupabase } from "@markbase/server/supabase";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import type { MarkdreamMemory, MarkdreamResult, MarkdreamRun, MarkdreamTarget } from "../src/server/markdream";
import type { Endpoint } from "../src/handlers/define";
import { DREAMED_A_MONTH } from "@markbase/shared/pricing";
import { flagFor, limitRuns, unlimitedDreams } from "./unlimited-dreams";

// A dream from outside, the way a developer with a key runs one: make a vault,
// put documents in it, start a run, follow it, and read what it changed, what
// it found and the pages it keeps. Against a real Supabase, and a Markdream on
// this machine that answers what the test tells it to. Runs only when
// SUPABASE_URL and SUPABASE_KEY are set; skips in plain CI.

const { SUPABASE_URL: URL_, SUPABASE_KEY: KEY } = process.env;
type Answer = { status: number; body: Record<string, any> };

describe.skipIf(!URL_ || !KEY)("a vault's runs, findings and pages (live)", () => {
  const stamp = Date.now().toString(36);
  let admin: SupabaseClient;
  let H: typeof import("../src/handlers");
  let S: typeof import("../src/server");
  let server: Server;
  const people: string[] = [];
  const settings = { MARKDREAM_API_KEY: "test", MARKDREAM_CREDIT: "1", MARKDREAM_RATE: "1" };
  const before = Object.fromEntries(["MARKDREAM_URL", ...Object.keys(settings)].map((name) => [name, process.env[name]]));

  /** Markdream's runs, and the key each was started with. */
  const runs = new Map<string, MarkdreamRun & { key: string; agent?: { limit: number } }>();
  const markdream = (method: string, id: string | undefined, body: { source?: { key: string }; agent?: { limit: number } }): [number, object?] => {
    if (method === "POST") {
      const run = { id: crypto.randomUUID(), status: "queued", progress: null, error: null, counts: null, cost: null, result: null, key: body.source!.key, agent: body.agent } as const;
      runs.set(run.id, run);
      return [201, run];
    }
    const run = runs.get(id!);
    if (!run) return [404, { error: "No such run." }];
    if (method === "GET") return [200, run];
    runs.delete(id!);
    return [204];
  };

  beforeAll(async () => {
    configureSupabase(URL_!, KEY!);
    admin = createClient(URL_!, KEY!, { auth: { persistSession: false } });
    H = await import("../src/handlers");
    S = await import("../src/server");
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const [status, body] = markdream(req.method!, /\/runs\/([^/]+)$/.exec(req.url!)?.[1], chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {});
        res.writeHead(status, { "content-type": "application/json" }).end(body && JSON.stringify(body));
      });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    process.env.MARKDREAM_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    Object.assign(process.env, settings);
  }, 30_000);

  // Each test has the whole day's free runs to itself.
  beforeEach(async () => {
    const { error } = await admin.schema("docs").from("dream_runs").update({ started_at: "2026-01-01T00:00:00Z" }).eq("free", true);
    if (error) throw error;
  });

  afterAll(async () => {
    server?.close();
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    for (const id of people) {
      await admin.schema("docs").from("documents").delete().eq("owner_id", id);
      await admin.schema("docs").from("vaults").delete().eq("owner_id", id);
      await admin.auth.admin.deleteUser(id);
    }
  });

  async function account(): Promise<string> {
    const made = await admin.auth.admin.createUser({ email: `runs-${stamp}-${people.length}@example.com`, password: `pw-${stamp}-Aa1!`, email_confirm: true });
    if (made.error) throw made.error;
    people.push(made.data.user.id);
    await flagFor(admin, "dreams", made.data.user.id);
    return made.data.user.id;
  }

  async function call(endpoint: Endpoint, caller: Caller | string, params: Record<string, string> = {}, body?: object, query = ""): Promise<Answer> {
    const res = await endpoint.handle(
      new Request(`https://markbase.local/api/v1/x${query}`, {
        method: endpoint.def.method,
        headers: { "content-type": "application/json", ...(typeof caller === "string" ? { authorization: `Bearer ${caller}` } : { [CALLER_HEADER]: serializeCaller(caller) }) },
        ...(body && { body: JSON.stringify(body) }),
      }),
      params,
    );
    return { status: res.status, body: await res.json().catch(() => ({})) };
  }

  /** A developer's key, and a vault it made with these documents in it. */
  async function developer(documents: Record<string, string>, owner?: string) {
    const ownerId = owner ?? (await account());
    const me = { via: "api_key", ownerId, key: { id: `key-${stamp}`, provider: null, capability: null } } as unknown as Caller;
    const { vault } = (await call(H.createVaultEndpoint, me, {}, { name: "Support", welcome: false })).body;
    const id = vault.id as string;
    const docs: Record<string, string> = {};
    for (const [title, content] of Object.entries(documents)) {
      const made = await call(H.createDocEndpoint, me, {}, { title, content, vault_id: id });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      docs[title] = made.body.doc.id;
    }
    const at = (endpoint: Endpoint, params: Record<string, string> = {}, who: Caller = me) => call(endpoint, who, { id, ...params });
    return { ownerId, me, id, docs, at, start: () => at(H.startRunEndpoint), read: (run: string) => at(H.readRunEndpoint, { run }) };
  }

  const memory: MarkdreamMemory = { version: 1, dream: { docs: {}, pages: {}, moved: {} }, check: { docs: {}, pairs: {} }, pages: {} };
  /** Markdream is done with a run. */
  function finish(id: string, result: Partial<MarkdreamResult>) {
    const run = runs.get(id)!;
    run.status = "completed";
    run.counts = { documents: 2, read: 2, failed: result.failed?.length ?? 0, pages: result.pages?.length ?? 0, findings: result.findings?.length ?? 0 };
    run.cost = 0.5;
    run.result = { pages: [], findings: [], failed: [], unchecked: [], memory, ...result };
    return run.key;
  }
  const passage = (id: string, exact: string, newText?: string): MarkdreamTarget => ({ in: "document", id, title: "", anchor: { exact, prefix: "", suffix: "", line: 1 }, ...(newText && { newText }) });

  it("runs one, corrects an outdated document, and says what changed", async () => {
    const dev = await developer({ Policy: "Refunds take 30 days.", FAQ: "Refunds take 14 days.\n\nWe are in Riga.", Office: "We are in Oslo." });
    // Nothing but what the developer put there.
    expect((await call(H.listDocsEndpoint, dev.me, {}, undefined, `?vault=${dev.id}`)).body.docs).toHaveLength(3);
    expect((await dev.at(H.listRunsEndpoint)).body).toEqual({ available: true, starts: true, automatic: false, credit: { state: "open", left: 1, total: 1, unused: true, ends_at: expect.any(String) }, monthly: null, runs: [] });

    const started = await dev.start();
    expect(started).toEqual({ status: 202, body: { id: expect.any(String), status: "running" } });
    const run = started.body.id;
    expect(await dev.start()).toMatchObject({ status: 409, body: { code: "already_running", run_id: run } });
    expect((await dev.read(run)).body).toMatchObject({ status: "running", waiting: true, progress: null });
    runs.get(run)!.status = "running";
    runs.get(run)!.progress = { stage: "dream", done: 1, total: 3 };
    expect((await dev.read(run)).body).toMatchObject({ status: "running", ended_at: null, waiting: false, progress: { stage: "dream", done: 1, total: 3 } });

    // Markdream says it is over: it is saved without anyone asking.
    const key = finish(run, {
      findings: [
        { id: "late", kind: "outdated", action: "change", reason: "The policy is newer.", targets: [passage(dev.docs.FAQ, "Refunds take 14 days.", "Refunds take 30 days.")], evidence: [passage(dev.docs.Policy, "Refunds take 30 days.")] },
        { id: "where", kind: "conflict", action: "change", reason: "Two cities.", targets: [passage(dev.docs.FAQ, "We are in Riga.", "We are in Oslo."), passage(dev.docs.Office, "We are in Oslo.", "We are in Riga.")], evidence: [] },
      ],
      pages: [{ id: "p1", status: "live", slug: "refunds", title: "Refunds", text: `- Refunds take 30 days. [Policy](${dev.docs.Policy}): "Refunds take 30 days."` }],
      failed: [{ id: dev.docs.Office, error: "Too long." }],
    });
    expect(await call(H.dreamDoneEndpoint, key, {}, { run })).toEqual({ status: 200, body: { saved: true } });
    expect((await call(H.dreamDoneEndpoint, key, {}, { run })).status).toBe(401);
    expect(runs.has(run)).toBe(false);

    const [page] = (await dev.at(H.listPagesEndpoint)).body.pages;
    expect(page).toEqual({ id: expect.any(String), title: "Refunds", path: "dream/refunds.md", updated_at: expect.any(String), url: expect.stringContaining(`/dashboard/documents/${page.id}?vault=${dev.id}`) });
    expect((await dev.at(H.readPageEndpoint, { page: page.id })).body.page.content).toContain("Refunds take 30 days. [Policy]");
    expect((await dev.at(H.readPageEndpoint, { page: dev.docs.FAQ })).status).toBe(404);

    const { body: detail } = await dev.read(run);
    expect(detail).toEqual({
      id: run,
      status: "completed",
      error: "1 document could not be read. The next run tries again.",
      ended_by: null,
      started_at: expect.any(String),
      ended_at: expect.any(String),
      documents_read: 2,
      pages_changed: 1,
      findings: { new: 2, resolved: 0 },
      waiting: false,
      progress: null,
      changes: { documents: [{ id: dev.docs.FAQ, title: "FAQ" }], pages: [{ id: page.id, title: "Refunds", status: "live" }], findings: ["late", "where"] },
      failed: [{ id: dev.docs.Office, title: "Office", error: "Too long." }],
    });
    // The correction is there, as a change that can be rejected.
    expect((await call(H.readDocEndpoint, dev.me, { id: dev.docs.FAQ })).body.doc.content).toContain("Refunds take 30 days.");
    expect(await S.readDocCrdt(dev.docs.FAQ, "", (doc) => revisionsOf(doc, null).revisions)).toHaveLength(1);

    const { findings } = (await dev.at(H.listFindingsEndpoint)).body;
    expect(Object.fromEntries(findings.map((f: { id: string; state: string }) => [f.id, f.state]))).toEqual({ late: "changed", where: "open" });
    expect(findings.find((f: { id: string }) => f.id === "late")).toMatchObject({
      kind: "outdated",
      reason: "The policy is newer.",
      targets: [{ in: "document", id: dev.docs.FAQ, title: "FAQ", anchor: { exact: "Refunds take 14 days.", line: 1 }, new_text: "Refunds take 30 days." }],
      evidence: [{ id: dev.docs.Policy, title: "Policy" }],
    });

    // Made private since: it is in none of them, not even by its title.
    await call(H.renameDocEndpoint, { via: "session", ownerId: dev.ownerId, email: "d@example.com" } as Caller, { id: dev.docs.FAQ }, { path: "Private/FAQ.md" });
    expect((await dev.at(H.listFindingsEndpoint)).body.findings).toEqual([]);
    expect((await dev.read(run)).body.changes.documents).toEqual([]);
  }, 60_000);

  it("saves a long result over several calls, and counts what a later run no longer finds", async () => {
    const many = Array.from({ length: 25 }, (_, i) => i);
    const dev = await developer({ A: many.map((i) => `fact ${i} is one.`).join("\n\n"), B: many.map((i) => `fact ${i} is two.`).join("\n\n") });
    const putBack = await unlimitedDreams(admin, dev.ownerId);
    try {
      const { id: run } = (await dev.start()).body;
      const findings = many.map((i) => ({ id: `f${i}`, kind: "conflict" as const, action: "change" as const, reason: "They differ.", targets: [passage(dev.docs.A, `fact ${i} is one.`), passage(dev.docs.B, `fact ${i} is two.`)], evidence: [] }));
      const key = finish(run, { findings });
      expect((await call(H.dreamDoneEndpoint, key, {}, { run })).body).toEqual({ saved: false });
      expect((await dev.at(H.listRunsEndpoint)).body.runs[0]).toMatchObject({ status: "running", findings: { new: 20 } });
      expect((await call(H.dreamDoneEndpoint, key, {}, { run })).body).toEqual({ saved: true });
      expect((await dev.read(run)).body.findings).toEqual({ new: 25, resolved: 0 });

      const { id: next } = (await dev.start()).body;
      finish(next, { findings: findings.slice(0, 5) });
      // Nobody called: asking about it saves it.
      expect((await dev.read(next)).body).toMatchObject({ status: "completed", findings: { new: 0, resolved: 20 } });
      expect((await dev.at(H.listRunsEndpoint)).body.runs.map((r: { id: string }) => r.id)).toEqual([next, run]);
    } finally {
      await putBack();
    }
  }, 60_000);

  it("says when an agent's run ended at its limit, and counts only what it settled", async () => {
    const dev = await developer({ A: "fact 1 is one.\n\nfact 2 is one.", B: "fact 1 is two.\n\nfact 2 is two." });
    const putBack = await unlimitedDreams(admin, dev.ownerId);
    try {
      const { id: run } = (await dev.start()).body;
      const findings = [1, 2].map((i) => ({ id: `f${i}`, kind: "conflict" as const, action: "change" as const, reason: "They differ.", targets: [passage(dev.docs.A, `fact ${i} is one.`), passage(dev.docs.B, `fact ${i} is two.`)], evidence: [] }));
      finish(run, { findings });
      expect((await dev.read(run)).body.findings).toEqual({ new: 2, resolved: 0 });
      const { id: next } = (await dev.start()).body;
      finish(next, {});
      runs.get(next)!.cost = 0;
      runs.get(next)!.result = { pages: [], findings: [], failed: [], settled: ["f1", "unheard-of"], done: [dev.docs.A], endedBy: "limit" };
      expect((await dev.read(next)).body).toMatchObject({ status: "completed", ended_by: "limit", error: expect.any(String), findings: { new: 0, resolved: 1 } });
      expect((await dev.at(H.listFindingsEndpoint)).body.findings.map((f: { id: string }) => f.id)).toEqual(["f2"]);
    } finally {
      await putBack();
    }
  }, 60_000);

  it("closes a conflict an agent was through with once someone has rewritten a side of it, and no other", async () => {
    const dev = await developer({ A: "fact 1 is one.\n\nfact 2 is one.", B: "fact 1 is two.\n\nfact 2 is two." });
    const putBack = await unlimitedDreams(admin, dev.ownerId);
    try {
      const { id: run } = (await dev.start()).body;
      const findings = [1, 2].map((i) => ({ id: `f${i}`, kind: "conflict" as const, action: "change" as const, reason: "They differ.", targets: [passage(dev.docs.A, `fact ${i} is one.`), passage(dev.docs.B, `fact ${i} is two.`)], evidence: [] }));
      finish(run, { findings });
      await dev.read(run);
      await S.editDocCrdt(dev.docs.A, "", { actor: { kind: "user", userId: dev.ownerId, name: "Person" } }, (doc) => setMarkdown(doc, "fact 1 is two.\n\nfact 2 is one."));
      const again = async (done: string[]) => {
        const { id } = (await dev.start()).body;
        finish(id, {});
        runs.get(id)!.result = { pages: [], findings: [], failed: [], settled: [], done, endedBy: null };
        return (await dev.read(id)).body.findings;
      };
      // Not through with the document: whether they still disagree is not known.
      expect(await again([])).toEqual({ new: 0, resolved: 0 });
      expect(await again([dev.docs.A])).toEqual({ new: 0, resolved: 1 });
      expect((await dev.at(H.listFindingsEndpoint)).body.findings.map((f: { id: string }) => f.id)).toEqual(["f2"]);
    } finally {
      await putBack();
    }
  }, 60_000);

  it("ends with one page to start at, without a word of what was made private during the run", async () => {
    const dev = await developer({ A: "Pay is 9.", B: "Office is Riga.", C: "Office is Oslo." });
    const putBack = await unlimitedDreams(admin, dev.ownerId);
    try {
      const { id: run } = (await dev.start()).body;
      finish(run, {});
      const page = (slug: string, text: string) => ({ id: crypto.randomUUID(), status: "live" as const, slug, title: slug, text });
      runs.get(run)!.result = {
        pages: [page("offices", `Two offices. [B](${dev.docs.B}): "Office is Riga."`), page("pay", `Pay. [A](${dev.docs.A}): "Pay is 9."`)],
        findings: [{ id: "f1", kind: "conflict", action: "change", reason: "Riga or Oslo.", targets: [passage(dev.docs.B, "Office is Riga."), passage(dev.docs.C, "Office is Oslo.")], evidence: [] }],
        failed: [],
        settled: [],
        done: [],
        start: ["- Offices: [[offices]]", "- What we pay: [[pay]]", `- One salary: [A](${dev.docs.A})`],
        endedBy: null,
      };
      await S.setDocumentPath(dev.docs.A, "Private/A.md");
      await dev.read(run);
      const [first] = await S.livePages(dev.id);
      expect(first).toMatchObject({ title: "__index__" });
      const text = await S.readDocCrdt(first.docId, "", getMarkdown);
      expect(text).toContain(`Riga or Oslo. See [B](${dev.docs.B}), [C](${dev.docs.C}).`);
      expect(text).toMatch(/^## Where to look\n\n- Offices: \[\[offices\]\]\n\n## Only you can say\n/);
      // An agent asks for it by its name.
      expect((await dev.at(H.readPageEndpoint, { page: "__index__" })).body.page).toMatchObject({ id: first.docId, content: text });
    } finally {
      await putBack();
    }
  }, 60_000);

  it("says when a run of the fixed steps ended at its limit, and which documents it did not get to", async () => {
    const dev = await developer({ A: "one", B: "two" });
    const { id: run } = (await dev.start()).body;
    finish(run, { failed: [{ id: dev.docs.B, error: "The limit was reached." }], endedBy: "limit" });
    expect((await dev.read(run)).body).toMatchObject({ status: "completed", ended_by: "limit", error: expect.stringContaining("spending limit"), failed: [{ id: dev.docs.B, title: "B" }] });
  }, 60_000);

  it("saves runs that ended while nobody asked, past one that fails", async () => {
    const many = Array.from({ length: 25 }, (_, i) => i);
    const facts = (what: string) => many.map((i) => `fact ${i} is ${what}.`).join("\n\n");
    const ended = await developer({ A: facts("one"), B: facts("two") });
    const going = await developer({ A: "one" });
    const broken = await developer({ A: "one" });
    const [run, on, lost] = [(await ended.start()).body.id, (await going.start()).body.id, (await broken.start()).body.id];
    // More than one call saves.
    finish(run, { findings: many.map((i) => ({ id: `f${i}`, kind: "conflict" as const, action: "change" as const, reason: "They differ.", targets: [passage(ended.docs.A, `fact ${i} is one.`), passage(ended.docs.B, `fact ${i} is two.`)], evidence: [] })) });
    finish(lost, {});
    runs.get(lost)!.result!.pages = null!;
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect((await S.saveEndedDreams(0)).saved).toBe(0);
      const { saved, failed } = await S.saveEndedDreams(Date.now() + 30_000);
      expect([saved >= 1, failed >= 1]).toEqual([true, true]);
    } finally {
      error.mockRestore();
    }
    const statusOf = async (id: string) => (await admin.schema("docs").from("dream_runs").select("status, new_findings").eq("id", id).single()).data!;
    expect(await statusOf(run)).toMatchObject({ status: "completed", new_findings: { length: 25 } });
    expect((await statusOf(on)).status).toBe("running");
    expect((await statusOf(lost)).status).toBe("running");
  }, 60_000);

  describe("that its owner does, with markdream on their own computer", () => {
    const own = (dev: Awaited<ReturnType<typeof developer>>) => dev.at(H.startOwnRunEndpoint);
    const nothing = { pages: [], findings: [], settled: [], done: [], failed: [], endedBy: null };
    /** The dream a vault has, as the database keeps it. */
    const dreamAt = async (id: string) => (await admin.schema("docs").from("dreams").select("run_id, read_key, started_at").eq("vault_id", id).single()).data!;

    it("gives the vault a dream where Markbase has none to run", async () => {
      const dev = await developer({ Policy: "Refunds take 30 days." });
      vi.stubEnv("MARKDREAM_URL", "");
      try {
        expect((await dev.at(H.listRunsEndpoint)).body).toEqual({ available: false, starts: false, automatic: null, credit: null, monthly: null, runs: [] });
        const { id: run, source } = (await own(dev)).body;
        expect((await call(H.dreamResultEndpoint, source.key, {}, { run, error: "The model did not answer." })).body).toEqual({ saved: true });
        expect((await dev.at(H.listRunsEndpoint)).body).toMatchObject({ available: true, starts: false, runs: [{ id: run, status: "failed" }] });
        expect((await dev.start()).status).toBe(404);
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it("reads the vault with the key it is given, and saves what it found with it", async () => {
      const dev = await developer({ Policy: "Refunds take 30 days.", FAQ: "Refunds take 14 days." });
      const started = await own(dev);
      expect(started).toEqual({ status: 201, body: { id: expect.any(String), source: { url: expect.stringMatching(/^http.*\/api\/v1\/dream$/), key: expect.stringContaining(dev.id) } } });
      const { id: run, source } = started.body;
      // The service knows nothing of it, and nobody else starts one meanwhile.
      expect(runs.has(run)).toBe(false);
      expect(await own(dev)).toMatchObject({ status: 409, body: { code: "already_running", run_id: run } });
      expect(await dev.start()).toMatchObject({ status: 409, body: { run_id: run } });
      expect((await dev.read(run)).body).toMatchObject({ status: "running", progress: null });
      expect((await call(H.dreamChangesEndpoint, source.key)).body.files).toHaveLength(2);
      expect((await call(H.dreamDoneEndpoint, source.key, {}, { run })).body).toEqual({ saved: false });

      const result = {
        ...nothing,
        done: [dev.docs.Policy, dev.docs.FAQ],
        pages: [{ id: crypto.randomUUID(), status: "live", slug: "refunds", title: "Refunds", text: `Refunds take 30 days. [Policy](${dev.docs.Policy}): "Refunds take 30 days."` }],
        findings: [{ id: "late", kind: "outdated", action: "change", reason: "The policy is newer.", targets: [passage(dev.docs.FAQ, "Refunds take 14 days.", "Refunds take 30 days.")], evidence: [passage(dev.docs.Policy, "Refunds take 30 days.")] }],
      };
      expect((await call(H.dreamResultEndpoint, "x", {}, { run, result })).status).toBe(401);
      expect((await call(H.dreamResultEndpoint, source.key, {}, { run, result: {} })).status).toBe(400);
      expect((await call(H.dreamResultEndpoint, source.key, {}, { run: crypto.randomUUID(), result })).status).toBe(409);
      expect(await call(H.dreamResultEndpoint, source.key, {}, { run, result, cost: 0.4 })).toEqual({ status: 200, body: { saved: true } });
      // Its key was for that run alone.
      expect((await call(H.dreamResultEndpoint, source.key, {}, { run, result })).status).toBe(401);
      expect((await call(H.dreamFilesEndpoint, source.key)).status).toBe(401);
      expect((await dev.read(run)).body).toMatchObject({ status: "completed", documents_read: 2, pages_changed: 1, findings: { new: 1 }, changes: { documents: [{ id: dev.docs.FAQ }] } });
      expect((await call(H.readDocEndpoint, dev.me, { id: dev.docs.FAQ })).body.doc.content).toContain("Refunds take 30 days.");

      // It costs us nothing, so the free one is still there, and the service does it as before.
      const { id: next } = (await dev.start()).body;
      expect(runs.has(next)).toBe(true);
      finish(next, {});
      expect((await dev.read(next)).body.status).toBe("completed");
    }, 60_000);

    it("saves a long result over several calls", async () => {
      const many = Array.from({ length: 25 }, (_, i) => i);
      const dev = await developer({ A: many.map((i) => `fact ${i} is one.`).join("\n\n"), B: many.map((i) => `fact ${i} is two.`).join("\n\n") });
      const { id: run, source } = (await own(dev)).body;
      const result = { ...nothing, findings: many.map((i) => ({ id: `f${i}`, kind: "conflict", action: "change", reason: "They differ.", targets: [passage(dev.docs.A, `fact ${i} is one.`), passage(dev.docs.B, `fact ${i} is two.`)], evidence: [] })) };
      expect((await call(H.dreamResultEndpoint, source.key, {}, { run, result })).body).toEqual({ saved: false });
      expect((await call(H.dreamResultEndpoint, source.key, {}, { run, result })).body).toEqual({ saved: true });
      expect((await dev.read(run)).body.findings).toEqual({ new: 25, resolved: 0 });
    }, 60_000);

    it("ends when it failed, when it is stopped, and a day after a computer went quiet", async () => {
      const dev = await developer({ A: "one" });
      const first = (await own(dev)).body;
      expect((await call(H.dreamResultEndpoint, first.source.key, {}, { run: first.id, error: "No model." })).body).toEqual({ saved: true });
      expect((await dev.read(first.id)).body).toMatchObject({ status: "failed", error: "No model." });
      const second = (await own(dev)).body;
      // What the first did not get to is there for the second.
      expect((await call(H.dreamChangesEndpoint, second.source.key)).body.files).toHaveLength(1);
      expect((await dev.at(H.stopRunEndpoint, { run: second.id })).body.status).toBe("stopped");
      expect((await call(H.dreamChangesEndpoint, second.source.key)).status).toBe(401);
      const third = (await own(dev)).body;
      await admin.schema("docs").from("dreams").update({ started_at: "2026-01-01T00:00:00Z" }).eq("vault_id", dev.id);
      const fourth = await own(dev);
      expect(fourth.status).toBe(201);
      expect((await dev.read(third.id)).body).toMatchObject({ status: "failed", error: expect.stringContaining("never finished") });
      expect((await call(H.dreamChangesEndpoint, third.source.key)).status).toBe(401);
    }, 60_000);

    it("is the owner's to start, once there is something to read, and leaves nothing behind when it can't", async () => {
      const dev = await developer({});
      expect(await own(dev)).toMatchObject({ status: 409, body: { code: "nothing_to_read" } });
      expect((await dev.at(H.startOwnRunEndpoint, {}, { via: "session", ownerId: await account(), email: "x@example.com" } as Caller)).status).toBe(403);
      expect(await dreamAt(dev.id)).toEqual({ run_id: null, read_key: null, started_at: null });
    }, 60_000);
  });

  it("stops one, and keeps it in the list", async () => {
    const dev = await developer({ A: "one" });
    const { id: run } = (await dev.start()).body;
    expect((await dev.at(H.stopRunEndpoint, { run: crypto.randomUUID() })).status).toBe(404);
    expect(await dev.at(H.stopRunEndpoint, { run })).toEqual({ status: 200, body: { id: run, status: "stopped" } });
    expect(runs.has(run)).toBe(false);
    expect((await dev.read(run)).body).toMatchObject({ status: "stopped", error: null });
    expect(await dev.at(H.stopRunEndpoint, { run })).toMatchObject({ status: 409, body: { code: "already_over" } });
  }, 60_000);

  it("does not stop one whose result is there to save", async () => {
    const dev = await developer({ A: "one" });
    const { id: run } = (await dev.start()).body;
    finish(run, {});
    expect((await dev.at(H.stopRunEndpoint, { run })).status).toBe(409);
    expect((await dev.read(run)).body.status).toBe("completed");
  }, 60_000);

  it("goes by the limit the database has when it starts", async () => {
    const dev = await developer({ A: "one" });
    const putBack = await unlimitedDreams(admin, dev.ownerId);
    const limitBack = await limitRuns(admin, 0.75);
    try {
      const asked = async () => {
        const { id } = (await dev.start()).body;
        const { agent } = runs.get(id)!;
        await dev.at(H.stopRunEndpoint, { run: id });
        return agent;
      };
      expect(await asked()).toEqual({ limit: 0.75 });
      await limitRuns(admin, 2);
      expect(await asked()).toEqual({ limit: 2 });
      await limitRuns(admin, null);
      expect(await asked()).toBeUndefined();
    } finally {
      await limitBack();
      await putBack();
    }
  }, 60_000);

  describe("on a plan's monthly documents", () => {
    /** An account with this many documents left of Pro's month. */
    async function onPro(left: number, documents: Record<string, string>) {
      const dev = await developer(documents);
      const plan = await admin.from("user_plans").insert({ user_id: dev.ownerId, plan: "pro", since: new Date(Date.now() - 60_000).toISOString() });
      if (plan.error) throw plan.error;
      const spent = await admin.schema("docs").from("dream_runs").insert({ id: crypto.randomUUID(), owner_id: dev.ownerId, status: "completed", monthly_documents: DREAMED_A_MONTH.pro - left });
      if (spent.error) throw spent.error;
      // Its credit is over.
      const run = await admin.schema("docs").from("dream_runs").insert({ id: crypto.randomUUID(), owner_id: dev.ownerId, status: "completed", free: true, cost: 100 });
      if (run.error) throw run.error;
      const monthly = async () => (await dev.at(H.listRunsEndpoint)).body.monthly.left as number;
      const listed = async (run: string) => ((await call(H.dreamChangesEndpoint, runs.get(run)!.key)).body.files as { id: string }[]).map((f) => f.id);
      const end = async (run: string, done: string[], over = {}) => {
        finish(run, {});
        runs.get(run)!.result = { pages: [], findings: [], failed: [], settled: [], done, endedBy: null, ...over };
        return (await dev.read(run)).body;
      };
      return { ...dev, monthly, listed, end };
    }
    const five = Object.fromEntries(["A", "B", "C", "D", "E"].map((t) => [t, `This is ${t}.`]));

    it("reads no more than are left, counts what it was through with, and leaves the rest for the next month", async () => {
      const dev = await onPro(3, five);
      const { id: first } = (await dev.start()).body;
      const list = await dev.listed(first);
      expect(list).toHaveLength(3);
      // One it did not get to is not counted, and is read next.
      expect(await dev.end(first, list.slice(0, 2), { endedBy: "limit" })).toMatchObject({ status: "completed", ended_by: "limit" });
      expect(await dev.monthly()).toBe(1);

      const { id: second } = (await dev.start()).body;
      const next = await dev.listed(second);
      expect(next).toEqual([list[2]]);
      await dev.end(second, next);
      expect(await dev.monthly()).toBe(0);
      expect(await dev.start()).toMatchObject({ status: 402, body: { code: "month_used", renews_at: (await dev.at(H.listRunsEndpoint)).body.monthly.renews_at } });

      // The month after: the whole amount, and the documents that waited.
      const { error } = await admin.schema("docs").from("dream_runs").update({ started_at: "2026-01-01T00:00:00Z" }).eq("owner_id", dev.ownerId);
      if (error) throw error;
      expect(await dev.monthly()).toBe(DREAMED_A_MONTH.pro);
      const { id: third } = (await dev.start()).body;
      const rest = await dev.listed(third);
      expect([...list, ...rest].sort()).toEqual(Object.values(dev.docs).sort());
      await dev.end(third, rest);
      expect(await dev.start()).toMatchObject({ status: 409, body: { code: "nothing_new" } });
    }, 60_000);

    it("counts nothing for private or deleted documents, or a run that failed, and what a stopped one had read", async () => {
      const dev = await onPro(10, five);
      await call(H.renameDocEndpoint, { via: "session", ownerId: dev.ownerId, email: "d@example.com" } as Caller, { id: dev.docs.A }, { path: "Private/A.md" });
      const { id: failed } = (await dev.start()).body;
      Object.assign(runs.get(failed)!, { status: "failed", error: "No model." });
      expect((await dev.read(failed)).body.status).toBe("failed");
      expect(await dev.monthly()).toBe(10);

      const { id: stopped } = (await dev.start()).body;
      Object.assign(runs.get(stopped)!, { status: "running", cost: 0.1, progress: { stage: "dream", done: 3, total: 5 } });
      expect((await dev.at(H.stopRunEndpoint, { run: stopped })).status).toBe(200);
      // One of the five on its list was private.
      expect(await dev.monthly()).toBe(8);

      const { id: run } = (await dev.start()).body;
      await S.deleteDocument(dev.docs.B);
      await dev.end(run, Object.values(dev.docs));
      expect(await dev.monthly()).toBe(5);
    }, 60_000);

    it("of the fixed steps, counts what they say they read", async () => {
      const dev = await onPro(10, five);
      const { id: run } = (await dev.start()).body;
      finish(run, {});
      await dev.read(run);
      expect(await dev.monthly()).toBe(8);
    }, 60_000);
  });

  describe("without the flag that lifts it", () => {
    let dev: Awaited<ReturnType<typeof developer>>;
    beforeEach(async () => {
      dev = await developer({ A: "one" });
    });

    it("an account spends one credit, in whichever vault, and a run that failed before it cost anything is no loss", async () => {
      const failed = (await dev.start()).body.id;
      Object.assign(runs.get(failed)!, { status: "failed", error: "No model." });
      expect((await dev.read(failed)).body).toMatchObject({ status: "failed", error: "No model." });
      const { id: run } = (await dev.start()).body;
      finish(run, {});
      runs.get(run)!.cost = 100;
      expect((await dev.read(run)).body.status).toBe("completed");
      expect(await dev.start()).toMatchObject({ status: 402, body: { code: "credit_used" } });
      expect((await dev.at(H.listRunsEndpoint)).body.credit).toMatchObject({ state: "used", left: 0 });
      // Not by starting over in a new vault either.
      await call(H.deleteVaultEndpoint, dev.me, { id: dev.id });
      const again = await developer({ A: "one" }, dev.ownerId);
      expect(await again.start()).toMatchObject({ status: 402, body: { code: "credit_used" } });
    }, 60_000);

    it("charges a run that was stopped, or whose vault was deleted, what it had cost, and one nobody heard of again what was last known", async () => {
      const left = async (of: typeof dev) => (await of.at(H.listRunsEndpoint)).body.credit.left;
      const { id: stopped } = (await dev.start()).body;
      Object.assign(runs.get(stopped)!, { status: "running", cost: 0.04 });
      expect((await dev.at(H.stopRunEndpoint, { run: stopped })).status).toBe(200);
      // The request that was cut off is counted as the most it may have cost.
      expect(await left(dev)).toBeCloseTo(0.8);

      const { id: lost } = (await dev.start()).body;
      Object.assign(runs.get(lost)!, { status: "running", cost: 0.05 });
      await dev.read(lost);
      runs.delete(lost);
      expect((await dev.read(lost)).body.status).toBe("failed");
      expect(await left(dev)).toBeCloseTo(0.75);

      const { id: gone } = (await dev.start()).body;
      Object.assign(runs.get(gone)!, { status: "completed", cost: 0.1 });
      await call(H.deleteVaultEndpoint, dev.me, { id: dev.id });
      expect(runs.has(gone)).toBe(false);
      expect(await left(await developer({ A: "one" }, dev.ownerId))).toBeCloseTo(0.65);
    }, 60_000);

    it("runs one vault at a time, and notices when the other is done", async () => {
      const { id: run } = (await dev.start()).body;
      const other = await developer({ A: "one" }, dev.ownerId);
      expect(await other.start()).toMatchObject({ status: 409, body: { code: "other_run_going" } });
      finish(run, {});
      runs.get(run)!.cost = 0.01;
      expect((await other.start()).status).toBe(202);
    }, 60_000);

    it("starts none once the day's money may be spent, over all accounts", async () => {
      // Two that are going, each of which may cost all that a run may.
      const limitBack = await limitRuns(admin, 0.5);
      process.env.MARKDREAM_DAILY_LIMIT = "1";
      try {
        for (let i = 0; i < 2; i++) expect((await (await developer({ A: "one" })).start()).status).toBe(202);
        expect(await dev.start()).toMatchObject({ status: 429, body: { code: "too_many_today" } });
      } finally {
        await limitBack();
        delete process.env.MARKDREAM_DAILY_LIMIT;
      }
    }, 60_000);

    it("lets one of two that start together go on", async () => {
      const other = await developer({ A: "one" }, dev.ownerId);
      const answers = await Promise.all([dev.start(), other.start()]);
      expect(answers.map((a) => a.status).sort()).toEqual([202, 409]);
      expect([...runs.values()].filter((r) => r.key.startsWith(dev.id) || r.key.startsWith(other.id))).toHaveLength(1);
    }, 60_000);
  });

  describe("that starts by itself", () => {
    const URL = "https://markbase.local/api/v1/dream";
    const table = (name: string) => admin.schema("docs").from(name);
    /** A zone where it is this hour now. */
    const zoneAt = (hour: number) => {
      const ahead = ((hour - new Date().getUTCHours() + 36) % 24) - 12;
      return `Etc/GMT${ahead > 0 ? "-" : "+"}${Math.abs(ahead)}`;
    };
    const turn = (dev: Awaited<ReturnType<typeof developer>>, automatic: boolean, time_zone = zoneAt(3)) => call(H.setDreamSettingsEndpoint, dev.me, { id: dev.id }, { automatic, time_zone });
    const runOfDream = async (id: string) => (await table("dreams").select("run_id").eq("vault_id", id).single()).data!.run_id as string | null;
    const dreams = async () => S.startDueDreams(URL, Date.now() + 30_000);
    const edit = (doc: string, content: string) => table("documents").update({ content, updated_at: new Date().toISOString() }).eq("id", doc).throwOnError();
    /** The last dream was a day ago. */
    const nextNight = (id: string) => table("dreams").update({ started_at: new Date(Date.now() - 24 * 60 * 60_000).toISOString() }).eq("vault_id", id).throwOnError();
    /** A vault that has had its first dream, and dreams by itself. */
    const dreamer = async (owner?: string) => {
      const dev = await developer({ A: "one", "Private/B": "mine" }, owner);
      const { id } = (await dev.start()).body;
      finish(id, {});
      runs.get(id)!.cost = 0.01;
      await dev.read(id);
      await nextNight(dev.id);
      expect((await turn(dev, true)).body).toEqual({ automatic: true });
      expect((await dev.at(H.listRunsEndpoint)).body.automatic).toBe(true);
      return dev;
    };

    it("starts at night, once, and only when something it reads changed", async () => {
      const dev = await dreamer();
      await dreams();
      expect(await runOfDream(dev.id)).toBeNull();
      // Private is not read.
      await table("documents").update({ path: "Private/B.md" }).eq("id", dev.docs["Private/B"]).throwOnError();
      await dreams();
      expect(await runOfDream(dev.id)).toBeNull();

      await edit(dev.docs.A, "two");
      await turn(dev, true, zoneAt(12));
      await dreams();
      expect(await runOfDream(dev.id)).toBeNull();
      await turn(dev, false);
      await dreams();
      expect(await runOfDream(dev.id)).toBeNull();
      await turn(dev, true);
      await dreams();
      const run = await runOfDream(dev.id);
      expect(run).not.toBeNull();
      // One that is going is left to go on, and one a night is enough.
      await dreams();
      expect(await runOfDream(dev.id)).toBe(run);
      finish(run!, {});
      await S.saveEndedDreams(Date.now() + 30_000);
      await edit(dev.docs.A, "three");
      await dreams();
      expect(await runOfDream(dev.id)).toBeNull();
    }, 60_000);

    it("starts when a document it reads was added or deleted, and not for what is no document of a person's", async () => {
      const starts = async (dev: Awaited<ReturnType<typeof developer>>) => {
        await dreams();
        const run = await runOfDream(dev.id);
        if (!run) return false;
        finish(run, {});
        runs.get(run)!.cost = 0.01;
        await dev.read(run);
        await nextNight(dev.id);
        return true;
      };
      const dev = await dreamer();
      const add = async (path: string) => {
        const { data } = await table("documents").insert({ vault_id: dev.id, owner_id: dev.ownerId, title: path, content: "new", path }).select("id").single().throwOnError();
        return data!.id as string;
      };
      const trash = (id: string) => table("documents").update({ deleted_at: new Date().toISOString() }).eq("id", id).throwOnError();

      const added = await add("C.md");
      expect(await starts(dev)).toBe(true);
      expect(await starts(dev)).toBe(false);
      // One that was made and deleted between two dreams was never there for them.
      await trash(await add("Brief.md"));
      expect(await starts(dev)).toBe(false);
      await trash(added);
      expect(await starts(dev)).toBe(true);
      expect(await starts(dev)).toBe(false);
      await trash(await add("Private/E.md"));
      await table("documents").update({ created_at: new Date(0).toISOString() }).eq("vault_id", dev.id).eq("path", "Private/E.md").throwOnError();
      expect(await starts(dev)).toBe(false);

      // Its own page: written, changed by a person, deleted.
      const page = randomUUID();
      await S.saveDreamPage(dev.id, { id: page, title: "Topic", content: `It is one. [A](${dev.docs.A}): "one"`, path: "Dream/topic.md" });
      expect(await starts(dev)).toBe(false);
      await table("documents").update({ content: `By hand. [A](${dev.docs.A}): "one"` }).eq("dream_page_id", page).throwOnError();
      expect(await starts(dev)).toBe(false);

      // One that a page still quotes was made private, and one that nothing quotes was not read any more.
      const quiet = await add("D.md");
      expect(await starts(dev)).toBe(true);
      await table("documents").update({ path: "Private/D.md" }).eq("id", quiet).throwOnError();
      expect(await starts(dev)).toBe(false);
      await table("documents").update({ path: "Private/A.md" }).eq("id", dev.docs.A).throwOnError();
      expect(await starts(dev)).toBe(true);
      await S.deleteDreamPage(dev.id, page);
      expect(await starts(dev)).toBe(false);
    }, 120_000);

    it("does not dream again of what only it corrected, and does after a run that failed or that the model left off", async () => {
      const dev = await dreamer();
      await edit(dev.docs.A, "two");
      const { data: last } = await table("dream_runs").select("id").eq("vault_id", dev.id).single().throwOnError();
      const ended = (at: number) => table("dream_runs").update({ changed_documents: [dev.docs.A], ended_at: new Date(at).toISOString() }).eq("id", last!.id).throwOnError();
      await ended(Date.now() + 60_000);
      await dreams();
      expect(await runOfDream(dev.id)).toBeNull();
      await ended(Date.now() - 60_000);
      await dreams();
      const run = (await runOfDream(dev.id))!;
      Object.assign(runs.get(run)!, { status: "failed", error: "It broke.", cost: 0.01 });
      await dev.read(run);
      await nextNight(dev.id);
      await dreams();
      const next = (await runOfDream(dev.id))!;
      expect(next).not.toBeNull();
      finish(next, {});
      runs.get(next)!.cost = 0;
      runs.get(next)!.result = { pages: [], findings: [], failed: [], settled: [], done: [], endedBy: "model" };
      expect((await dev.read(next)).body).toMatchObject({ status: "completed", ended_by: "model" });
      await nextNight(dev.id);
      await dreams();
      expect(await runOfDream(dev.id)).not.toBeNull();
    }, 60_000);

    it("is over with the credit, and is not for an account without dreams", async () => {
      const dev = await dreamer();
      await edit(dev.docs.A, "two");
      const flagOff = await flagFor(admin, "dreams", dev.ownerId);
      await flagOff();
      expect((await dev.at(H.listRunsEndpoint)).body).toMatchObject({ starts: false, credit: null, automatic: null });
      expect((await dev.start()).status).toBe(404);
      await dreams();
      expect(await runOfDream(dev.id)).toBeNull();
      await flagFor(admin, "dreams", dev.ownerId);
      await table("dream_runs").update({ cost: 100 }).eq("vault_id", dev.id).throwOnError();
      await dreams();
      expect(await runOfDream(dev.id)).toBeNull();
      await table("dream_runs").update({ cost: 0.01 }).eq("vault_id", dev.id).throwOnError();
      await dreams();
      expect(await runOfDream(dev.id)).not.toBeNull();
    }, 60_000);

    it("needs a time zone there is", async () => {
      const dev = await developer({ A: "one" });
      expect((await turn(dev, true, "Mars/Base")).status).toBe(400);
      expect((await turn(dev, true, "America/Los_Angeles")).status).toBe(200);
      // Its first dream is for a person to start.
      await turn(dev, true);
      await dreams();
      expect(await runOfDream(dev.id)).toBeNull();
    }, 60_000);
  });

  it("is only for people in the vault, and only its owner starts one", async () => {
    const dev = await developer({ A: "one" });
    const stranger = { via: "session", ownerId: await account(), email: "s@example.com" } as Caller;
    for (const endpoint of [H.listRunsEndpoint, H.startRunEndpoint, H.readRunEndpoint, H.stopRunEndpoint, H.setDreamSettingsEndpoint, H.listFindingsEndpoint, H.listPagesEndpoint, H.readPageEndpoint])
      expect((await dev.at(endpoint, { run: "x", page: "x" }, stranger)).status, endpoint.def.id).toBe(403);
    expect((await dev.read("x")).status).toBe(404);
    const viewer = { ...dev.me, key: { id: "k", provider: null, capability: "viewer" } } as unknown as Caller;
    expect((await dev.at(H.startRunEndpoint, {}, viewer)).status).toBe(403);
    expect((await dev.at(H.listRunsEndpoint, {}, viewer)).status).toBe(200);
    expect((await dev.start()).status).toBe(202);
  }, 60_000);
});
