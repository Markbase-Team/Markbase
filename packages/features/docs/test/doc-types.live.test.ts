import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { configureSupabase } from "@markbase/server/supabase";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import { base64ToBytes, bytesToBase64 } from "@markbase/shared/docs/crdt-supabase";
import { getMarkdown, setMarkdown } from "@markbase/shared/docs/crdt";
import { restore, snapshot } from "@markbase/shared/docs/sync";

// The pass criteria for doc types, against a real Supabase: the migrations'
// tables and functions, the server code and the endpoints the app and agents
// call, with nothing mocked. Runs only when a Supabase is configured
// (`supabase start`, then SUPABASE_URL and SUPABASE_KEY, the SECRET key, as
// the server uses it); skips in plain CI.
//
// The goal: properties people and agents define themselves, indexed with no
// setup; retrieval agents define (views); and views whose answer follows the
// properties and the retrieval as they change. Two examples prove it:
//
//   1. A todo list. Each todo is a document with properties (due, priority,
//      done, anything). "Today" is a view an agent saves: todos due today.
//   2. A git commit. The documents it affects are found by a view an agent
//      saves (their `covers` globs against the commit's files), flagged for
//      review by setting properties on them, and "what needs review" is
//      another view, which a person works through.

const URL = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_KEY;

describe.skipIf(!URL || !KEY)("doc types pass criteria, against a real Supabase (live)", () => {
  let admin: SupabaseClient;
  let jessie: string;
  let sam: string;
  let vault: string;
  const made: string[] = [];
  const run = Date.now().toString(36);
  const TZ = "America/Los_Angeles";

  let H: typeof import("../src/handlers");

  const J = () => ({ via: "session", ownerId: jessie, email: `jessie-${run}@example.com` }) as Caller;
  const SAM = () => ({ via: "session", ownerId: sam, email: `sam-${run}@example.com` }) as Caller;
  // Jessie's Claude Code, on her API key: an agent, `agent:claude`.
  const CLAUDE = () => ({ via: "api_key", ownerId: jessie, key: { id: `key-${run}`, provider: "claude_code", capability: null } }) as Caller;

  type Ep = { handle: (req: Request, params: Record<string, string>) => Promise<Response> };
  async function call(ep: Ep, caller: Caller, opts: { id?: string; query?: Record<string, unknown>; body?: unknown } = {}) {
    const qs = opts.query
      ? "?" + new URLSearchParams(Object.entries(opts.query).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)])).toString()
      : "";
    const req = new Request(`https://markbase.local/api/v1/x${qs}`, {
      method: opts.body === undefined ? "GET" : "POST",
      headers: { [CALLER_HEADER]: serializeCaller(caller), "content-type": "application/json" },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
    const res = await ep.handle(req, opts.id ? { id: opts.id } : {});
    const text = await res.text();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
    return { status: res.status, body: body as Record<string, any> };
  }

  async function create(caller: Caller, title: string, content: string): Promise<string> {
    const { status, body } = await call(H.createDocEndpoint, caller, { body: { title, content, vault_id: vault } });
    expect(status, JSON.stringify(body)).toBe(201);
    made.push(body.doc.id);
    return body.doc.id;
  }
  const text = async (id: string) => (await call(H.readDocEndpoint, J(), { id })).body.doc.content as string;
  const saveView = async (caller: Caller, name: string, spec: unknown) => {
    const r = await call(H.saveViewEndpoint, caller, { body: { name, spec, vault_id: vault } });
    expect([200, 201], JSON.stringify(r.body)).toContain(r.status);
    made.push(r.body.id);
    return r.body;
  };
  const query = async (caller: Caller, q: Record<string, unknown>) => {
    const r = await call(H.queryViewEndpoint, caller, { query: { tz: TZ, ...q } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as { rows: { id: string; title: string; fields: Record<string, unknown> }[]; today: string };
  };
  const titles = (rows: { title: string }[]) => rows.map((r) => r.title);

  /** YYYY-MM-DD in Los Angeles, `offset` days from today there. */
  const day = (offset: number) => {
    const here = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    return new Date(Date.parse(`${here}T12:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
  };

  beforeAll(async () => {
    configureSupabase(URL!, KEY!);
    admin = createClient(URL!, KEY!, { auth: { persistSession: false } });
    const make = async (name: string) => {
      const { data, error } = await admin.auth.admin.createUser({
        email: `${name}-${run}@example.com`,
        password: `pw-${run}-${name}-Aa1!`,
        email_confirm: true,
        user_metadata: { display_name: name[0].toUpperCase() + name.slice(1) },
      });
      if (error) throw error;
      return data.user.id;
    };
    jessie = await make("jessie");
    sam = await make("sam");
    H = await import("../src/handlers");
    const { data, error } = await admin.schema("docs").from("vaults").insert({ name: `Release ${run}`, owner_id: jessie }).select("id").single();
    if (error) throw error;
    vault = data.id;
  }, 30_000);

  afterAll(async () => {
    if (!admin) return;
    if (made.length) await admin.schema("docs").from("documents").delete().in("id", made);
    for (const id of [jessie, sam].filter(Boolean)) {
      await admin.schema("docs").from("vaults").delete().eq("owner_id", id);
      await admin.auth.admin.deleteUser(id);
    }
  });

  describe("example 1: a todo list, and today as a view of it", () => {
    let dueToday: string;
    let dueTomorrow: string;
    let note: string;

    it("1. indexes whatever properties todos are written with, with no setup", async () => {
      dueToday = await create(J(), "Update Thomas's rec letter", `---\ntype: todo\ndue: ${day(0)}\npriority: 1\nenergy: high\n---\n\nAsk for the new draft.\n`);
      await create(J(), "Send the NIW draft", `---\ntype: todo\ndue: ${day(0)}\npriority: 2\n---\n`);
      dueTomorrow = await create(J(), "Record the release video", `---\ntype: todo\ndue: ${day(1)}\npriority: 1\n---\n`);
      await create(J(), "Book the venue", `---\ntype: todo\ndue: ${day(0)}\ndone: true\n---\n`);
      note = await create(J(), "Meeting notes", `---\ntype: note\ndue: ${day(0)}\n---\n`);

      // `energy` is a field nobody defined anywhere: it is indexed all the same.
      const { data } = await admin.schema("docs").from("doc_properties").select("key, v_text, v_num, v_date").eq("doc_id", dueToday).order("key");
      expect(data).toEqual([
        { key: "due", v_text: day(0), v_num: null, v_date: `${day(0)}T00:00:00+00:00` },
        { key: "energy", v_text: "high", v_num: null, v_date: null },
        { key: "priority", v_text: "1", v_num: 1, v_date: null },
        { key: "type", v_text: "todo", v_num: null, v_date: null },
      ]);
      // Written as written: the date is still a date.
      expect(await text(dueToday)).toContain(`due: ${day(0)}\n`);
    });

    it("2. an agent saves the view `today`, and it lists exactly today's open todos", async () => {
      await saveView(CLAUDE(), "today", {
        title: "Today",
        description: "Open todos due today",
        filter: { all: [{ field: "type", op: "eq", value: "todo" }, { field: "done", op: "ne", value: true }, { field: "due", op: "eq", value: "$today" }] },
        sort: [{ field: "priority" }],
        columns: ["$title", "due", "priority"],
      });
      const r = await query(J(), { view: "today" });
      expect(r.today).toBe(day(0));
      expect(titles(r.rows)).toEqual(["Update Thomas's rec letter", "Send the NIW draft"]);
      expect(r.rows[0].fields).toEqual({ $title: "Update Thomas's rec letter", due: day(0), priority: 1 });
    });

    it("3. the view follows the properties: changed through the API, or saved from the editor", async () => {
      // Pushed to tomorrow: it leaves today.
      expect((await call(H.setPropertyEndpoint, J(), { id: dueToday, body: { key: "due", value: day(1) } })).status).toBe(200);
      expect(titles((await query(J(), { view: "today" })).rows)).toEqual(["Send the NIW draft"]);

      // Moved to today in the editor (a CRDT snapshot, as the browser saves): it arrives.
      const state = (await call(H.readCrdtEndpoint, J(), { id: dueTomorrow })).body.state as string;
      const ydoc = restore(base64ToBytes(state));
      setMarkdown(ydoc, getMarkdown(ydoc).replace(`due: ${day(1)}`, `due: ${day(0)}`));
      expect((await call(H.writeCrdtEndpoint, J(), { id: dueTomorrow, body: { state: bytesToBase64(snapshot(ydoc)) } })).status).toBe(200);
      expect(titles((await query(J(), { view: "today" })).rows)).toEqual(["Record the release video", "Send the NIW draft"]);

      // Done: it leaves.
      await call(H.setPropertyEndpoint, J(), { id: dueTomorrow, body: { key: "done", value: true } });
      expect(titles((await query(J(), { view: "today" })).rows)).toEqual(["Send the NIW draft"]);
    });

    it("4. the view follows the retrieval: the agent widens it to tomorrow, and the next answer shows it", async () => {
      const again = await saveView(CLAUDE(), "today", {
        title: "Today and tomorrow",
        filter: { all: [{ field: "type", op: "eq", value: "todo" }, { field: "done", op: "ne", value: true }, { field: "due", op: "lte", value: "$today+1d" }] },
        sort: [{ field: "due" }, { field: "priority" }],
      });
      expect(again.created).toBe(false);
      expect(titles((await query(J(), { view: "today" })).rows)).toEqual(["Send the NIW draft", "Update Thomas's rec letter"]);
      // The note due today was never a todo, whatever the view.
      expect((await query(J(), { view: "today" })).rows.map((r) => r.id)).not.toContain(note);
      const listed = (await call(H.listViewsEndpoint, J())).body.views.filter((v: { vault_id: string }) => v.vault_id === vault);
      expect(listed).toEqual([expect.objectContaining({ name: "today", title: "Today and tomorrow" })]);
    });

    it("5. someone the view is shared with can query it by name, and sees only documents they can open", async () => {
      const samsTodo = await create(J(), "Sam: review the deck", `---\ntype: todo\ndue: ${day(0)}\n---\n`);
      const { data: v } = await admin.schema("docs").from("documents").select("id").eq("vault_id", vault).eq("path", ".markbase/views/today.yaml").single();
      await admin.schema("docs").from("members").insert([
        { doc_id: v!.id, user_id: sam, capability: "viewer" },
        { doc_id: samsTodo, user_id: sam, capability: "editor" },
      ]);
      expect(titles((await query(SAM(), { view: "today" })).rows)).toEqual(["Sam: review the deck"]);
    });
  });

  describe("example 2: a git commit flags the documents it affects for human review", () => {
    let repo: string;
    let billing: string, payments: string, auth: string, unrelated: string;
    const originals = new Map<string, string>();
    const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
    const write = (path: string, content: string) => {
      mkdirSync(join(repo, path, ".."), { recursive: true });
      writeFileSync(join(repo, path), content);
    };
    /** Commit what is written, and the commit as a hook sees it. */
    const commit = (message: string) => {
      git("add", "-A");
      git("-c", "user.name=Dev", "-c", "user.email=dev@example.com", "commit", "-q", "-m", message);
      const sha = git("rev-parse", "HEAD");
      const files = git("diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD").split("\n").filter(Boolean);
      return { sha, files, message };
    };
    /** What a post-commit hook (an agent, on its key) does: flag what the commit affects. */
    const flag = (c: { sha: string; files: string[]; message: string }) =>
      call(H.updateWhereEndpoint, CLAUDE(), {
        body: {
          view: "affected-by-commit",
          vault,
          params: { files: c.files, sha: c.sha, reason: `Code it covers changed: ${c.message}` },
          set: { needs_review: true, review_commit: "$params.sha", review_reason: "$params.reason", review_requested_at: "$now" },
        },
      });

    beforeAll(() => {
      repo = mkdtempSync(join(tmpdir(), "markbase-commit-"));
      git("init", "-q");
      write("src/billing/pay.ts", "export const pay = () => 1;\n");
      write("src/auth/session.ts", "export const session = () => 1;\n");
      write("README.md", "# App\n");
      commit("initial");
    });
    afterAll(() => rmSync(repo, { recursive: true, force: true }));

    it("1. documents say which code they describe; the agent saves the two views", async () => {
      billing = await create(J(), "Billing runbook", `---\ntype: runbook\n# what this describes\ncovers: [src/billing/**]\nowner: human:${jessie}\n---\n\n# Billing runbook\n\nRetry failed charges.\n`);
      payments = await create(J(), "Payments design", `---\ntype: design\ncovers:\n  - src/billing/pay.ts\n  - docs/payments.md\n---\n\n# Payments design\n`);
      auth = await create(J(), "Auth runbook", `---\ntype: runbook\ncovers: src/auth/\n---\n\n# Auth runbook\n`);
      unrelated = await create(J(), "Team offsite", `---\ntype: note\n---\n\n# Offsite\n`);
      for (const id of [billing, payments, auth, unrelated]) originals.set(id, await text(id));

      await saveView(CLAUDE(), "affected-by-commit", {
        description: "Documents whose covers match the files a commit changed ($params.files)",
        filter: { field: "covers", op: "path_matches", value: "$params.files" },
      });
      await saveView(CLAUDE(), "needs-review", {
        title: "Needs human review",
        filter: { field: "needs_review", op: "eq", value: true },
        sort: [{ field: "review_requested_at" }],
        columns: ["$title", "review_commit", "review_reason"],
      });
    });

    it("2. a real commit's files find exactly the documents it affects", async () => {
      write("src/billing/pay.ts", "export const pay = () => 2;\n");
      write("README.md", "# App, v2\n");
      const c = commit("Charge in cents");
      expect(c.files.sort()).toEqual(["README.md", "src/billing/pay.ts"]);
      const found = await query(CLAUDE(), { view: "affected-by-commit", params: { files: c.files } });
      expect(titles(found.rows).sort()).toEqual(["Billing runbook", "Payments design"]);
      (globalThis as Record<string, unknown>).__commit1 = c;
    });

    it("3. flagging them changes only their properties, in the agent's name, and nothing else", async () => {
      const c = (globalThis as Record<string, any>).__commit1 as { sha: string; files: string[]; message: string };
      const r = await flag(c);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.updated.map((u: { title: string }) => u.title).sort()).toEqual(["Billing runbook", "Payments design"]);
      expect(r.body.skipped).toEqual([]);

      for (const id of [billing, payments]) {
        const now = await text(id);
        const before = originals.get(id)!;
        // Every line that was there is still there, in order; the new ones are added to the front matter.
        const added = now.split("\n").filter((l) => !before.split("\n").includes(l));
        expect(added.map((l) => l.split(":")[0])).toEqual(["needs_review", "review_commit", "review_reason", "review_requested_at"]);
        expect(now).toContain(`review_commit: ${c.sha}\n`);
        expect(now.replace(/needs_review:.*\n|review_commit:.*\n|review_reason:.*\n|review_requested_at:.*\n/g, "")).toBe(before);
      }
      for (const id of [auth, unrelated]) expect(await text(id)).toBe(originals.get(id));

      // The timeline says who: Jessie's Claude, not Jessie.
      const events = (await call(H.docTimelineEndpoint, J(), { id: billing })).body.events as { kind: string; actor: { name: string; agent: boolean }; fields: { key?: string; version?: number } }[];
      const last = events.filter((e) => e.kind === "property.set").slice(-4);
      expect(last.map((e) => e.fields.key)).toEqual(["needs_review", "review_commit", "review_reason", "review_requested_at"]);
      for (const e of last) expect(e.actor).toEqual({ name: "Jessie's Claude", agent: true });
    });

    it("4. what needs review is a view, and the person sees it", async () => {
      const c = (globalThis as Record<string, any>).__commit1 as { sha: string };
      const r = await query(J(), { view: "needs-review" });
      expect(titles(r.rows).sort()).toEqual(["Billing runbook", "Payments design"]);
      expect(r.rows[0].fields.review_commit).toBe(c.sha);
    });

    it("5. a person reviews one: their confirmation is recorded, and it leaves the view", async () => {
      // Sam, given the runbook to review, checks it against the code and confirms it.
      // (Jessie wrote it, so she can't confirm her own words; see "guarantees" below.)
      await admin.schema("docs").from("members").insert({ doc_id: billing, user_id: sam, capability: "editor" });
      const confirmed = await call(H.verifyDocEndpoint, SAM(), { id: billing, body: {} });
      expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
      expect(confirmed.body.trust).toBe("human_confirmed");
      expect((await call(H.setPropertyEndpoint, SAM(), { id: billing, body: { key: "needs_review", value: false } })).status).toBe(200);
      expect(titles((await query(J(), { view: "needs-review" })).rows)).toEqual(["Payments design"]);
      // Reviewing it changed a property, not its words: the confirmation stands.
      expect((await call(H.docStatusEndpoint, J(), { id: billing })).body.trust).toBe("human_confirmed");
    });

    it("6. the next commit flags only what it touches", async () => {
      write("src/auth/session.ts", "export const session = () => 2;\n");
      const r = await flag(commit("Shorter sessions"));
      expect(r.body.updated.map((u: { title: string }) => u.title)).toEqual(["Auth runbook"]);
      expect(titles((await query(J(), { view: "needs-review" })).rows).sort()).toEqual(["Auth runbook", "Payments design"]);
      expect(await text(billing)).toContain("needs_review: false\n");
    });
  });

  describe("guarantees under both", () => {
    it("never returns a vault's own configuration as a document", async () => {
      const all = await query(J(), { spec: {}, vault });
      expect(all.rows.every((r) => !r.title.endsWith(".yaml") && r.title !== "today" && r.title !== "needs-review")).toBe(true);
    });

    it("takes a confirmation of your own change, and refuses one typed into front matter", async () => {
      const id = await create(J(), "Written by Jessie", `# Mine\n`);
      const own = await call(H.verifyDocEndpoint, J(), { id, body: {} });
      expect(own.status, JSON.stringify(own.body)).toBe(200);
      expect(own.body.trust).toBe("human_confirmed");
      expect((await call(H.setPropertyEndpoint, J(), { id, body: { key: "verified", value: [] } })).status).toBe(400);
    });

    it("keeps the confirmations, the property index and the query closed to the public key", async () => {
      const anonKey = process.env.SUPABASE_ANON_KEY;
      if (!anonKey) return;
      const anon = createClient(URL!, anonKey, { auth: { persistSession: false } });
      for (const table of ["doc_confirmations", "doc_properties"]) {
        const { error } = await anon.schema("docs").from(table).select("*").limit(1);
        expect(error, table).not.toBeNull();
      }
      const { error } = await anon.schema("docs").rpc("query_documents", { me: jessie, contains: {}, max_rows: 1 });
      expect(error).not.toBeNull();
    });
  });
});
