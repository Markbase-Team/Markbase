import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { configureSupabase } from "@markbase/server/supabase";
import { setMarkdown } from "@markbase/shared/docs";
import type { Actor } from "../src/server/auth";
import type { DreamSourceChange, DreamSourceEntry, DreamSourceFile } from "../src/server/dream-source";
import type { VaultRow } from "../src/server/vaults";
import { serveSource } from "./source-server";

// The tools a run of the dream reads a vault with, over HTTP against a real
// Supabase. No Markdream: the test holds the run's key itself. Runs only when
// SUPABASE_URL and SUPABASE_KEY are set; skips in plain CI.

const { SUPABASE_URL: URL, SUPABASE_KEY: KEY } = process.env;

describe.skipIf(!URL || !KEY)("what a run of the dream reads (live)", () => {
  const run = Date.now().toString(36);
  let admin: SupabaseClient;
  let S: typeof import("../src/server");
  let me: Actor;
  let owner: string;
  let source: string;
  let close: () => void;
  const db = () => admin.schema("docs");

  beforeAll(async () => {
    configureSupabase(URL!, KEY!);
    admin = createClient(URL!, KEY!, { auth: { persistSession: false } });
    S = await import("../src/server");
    ({ url: source, close } = await serveSource());
    const account = await admin.auth.admin.createUser({ email: `source-${run}@example.com`, password: `pw-${run}-Aa1!`, email_confirm: true });
    if (account.error) throw account.error;
    owner = account.data.user.id;
    me = { kind: "user", userId: owner, name: "Person" };
  }, 30_000);

  afterAll(async () => {
    close?.();
    if (!owner) return;
    await db().from("documents").delete().eq("owner_id", owner);
    await db().from("vaults").delete().eq("owner_id", owner);
    await admin.auth.admin.deleteUser(owner);
  });

  async function setup() {
    const vault: VaultRow = await S.createVault({ name: `Source ${run}`, owner_id: owner });
    const write = async (title: string, content: string, folder = "Knowledge") => (await S.createDocument({ title, content, owner_id: owner, by: me, vault_id: vault.id, path: folder ? `${folder}/${title}.md` : `${title}.md` })).id;
    const edit = (id: string, next: string) => S.editDocCrdt(id, "", { actor: me }, (doc) => setMarkdown(doc, next));
    /** The vault as a run finds it that has just begun. */
    const begin = async () => {
      const made = await db().from("dreams").upsert({ vault_id: vault.id, read_key: "secret" }, { onConflict: "vault_id" });
      if (made.error) throw made.error;
      const taken = await db().rpc("take_dream_changes", { vault: vault.id });
      if (taken.error) throw taken.error;
    };
    const ask = async <T = object>(path: string, body?: object, key = `${vault.id}.secret`): Promise<{ status: number; body: T }> => {
      const res = await fetch(`${source}${path}`, { headers: { authorization: `Bearer ${key}` }, ...(body && { method: "POST", body: JSON.stringify(body) }) });
      return { status: res.status, body: (await res.json()) as T };
    };
    type Files = { folders: string[]; files: DreamSourceEntry[]; next: string | null };
    const list = async (query = "") => (await ask<Files>(`/files${query}`)).body;
    const changes = async () => {
      const { files } = (await ask<{ files: DreamSourceChange[] }>("/changes")).body;
      return Object.fromEntries(files.map((f) => [f.id, f.state]));
    };
    const search = async (query: string, more = {}) => (await ask<{ files: DreamSourceEntry[] }>("/search", { query, ...more })).body.files.map((f) => f.title);
    const read = async (id: string, query = "") => ask<DreamSourceFile>(`/files/${id}${query}`);
    return { vault, write, edit, begin, ask, list, changes, search, read };
  }

  it("answers only the key of a run that is going", async () => {
    const { vault, begin, ask, write } = await setup();
    const id = await write("A", "Text.");
    const other = await setup();
    await begin();
    await other.begin();
    const paths: [string, object?][] = [["/changes"], ["/files"], ["/used"], ["/searched"], ["/search", { query: "text" }], [`/files/${id}`], [`/files/${id}/history`]];
    for (const [path, body] of paths) {
      expect((await ask(path, body)).status).toBe(200);
      for (const key of ["", "x", `${vault.id}.wrong`, `${vault.id}.`, `${other.vault.id}.secre`]) expect((await ask(path, body, key)).status).toBe(401);
    }
    // Another vault's run finds nothing of this one.
    expect((await other.ask(`/files/${id}`)).status).toBe(404);
    expect(await other.search("text")).toEqual([]);
    await db().from("dreams").update({ read_key: null }).eq("vault_id", vault.id);
    expect((await ask("/files")).status).toBe(401);
  }, 60_000);

  it("refuses what makes no sense", async () => {
    const { begin, ask, write } = await setup();
    const id = await write("A", "Text.");
    await begin();
    for (const path of ["/changes?after=x", "/files?after=1", `/files/${id}?from=0`, `/files/${id}?lines=many`, `/files/${id}/history?before=-1`]) expect((await ask(path)).status).toBe(400);
    for (const body of [{}, { query: 3 }, { query: "a", kind: "vault" }, { query: "a", limit: 0 }, { query: "a", limit: 51 }, { query: "a", limit: 1.5 }]) expect((await ask("/search", body)).status).toBe(400);
    for (const path of ["/files/not-an-id", `/files/${id}?version=latest`, `/files/${id}?version=99`, `/files/${crypto.randomUUID()}/history`]) expect((await ask(path)).status).toBe(path.includes("history") ? 410 : 404);
  }, 60_000);

  it("lists the vault a folder at a time, or all of it, and never Private", async () => {
    const { vault, write, begin, list } = await setup();
    const top = await write("Top", "Hello", "");
    const deep = await write("Deep", "World", "infra/k3s");
    const tab = (await S.createTab(deep)).id;
    const secret = await write("Secret", "CANARY", "Private/work");
    const hidden = (await S.createTab(secret)).id;
    const page = crypto.randomUUID();
    await S.saveDreamPage(vault.id, { id: page, title: "K3s", content: "A page.", path: "dream/k3s.md" });
    await begin();
    expect(await list("?folder=")).toMatchObject({ folders: ["dream", "infra"], files: [{ id: top, kind: "document", title: "Top", path: "Top.md", opens: "Hello" }], next: null });
    expect(await list("?folder=infra")).toMatchObject({ folders: ["k3s"], files: [] });
    expect((await list("?folder=/infra/k3s/")).files.map((f) => f.id).sort()).toEqual([deep, tab].sort());
    expect((await list("?folder=dream")).files).toMatchObject([{ id: page, kind: "page", path: "dream/k3s.md" }]);
    expect(await list("?folder=Private")).toMatchObject({ files: [] });
    expect(await list("?folder=Private/work")).toMatchObject({ files: [] });
    const all = await list();
    expect(all.files.map((f) => f.id).sort()).toEqual([top, deep, tab, page].sort());
    expect(all.folders).toEqual([]);
    expect(JSON.stringify(all)).not.toMatch(new RegExp(`CANARY|${hidden}`));
  }, 60_000);

  it("tells what agents opened on the most days, of what the run may read", async () => {
    const { write, begin, ask } = await setup();
    const [often, twice, once, app, secret] = await Promise.all([write("Often", "a"), write("Twice", "b"), write("Once", "c"), write("App", "d"), write("Secret", "CANARY", "Private")]);
    const read = (doc_id: string, days: number[], more = {}) => days.map((ago) => ({ owner_id: owner, actor_kind: "agent", provider: "claude_code", channel: "mcp", action: "docs_readDoc", outcome: "success", doc_id, created_at: new Date(Date.now() - ago * 86_400_000).toISOString(), ...more }));
    const { error } = await admin.from("user_analytics_events").insert([
      ...read(often, [1, 2, 3]),
      // Again and again on one day is one day, and the month before last does not count.
      ...read(twice, [1, 1, 1, 1, 2, 40, 41]),
      ...read(once, [1, 1]),
      ...read(app, [1, 2, 3, 4], { provider: "unknown" }),
      ...read(app, [1, 2, 3, 4], { outcome: "denied" }),
      ...read(app, [1, 2, 3, 4], { actor_kind: "person", provider: null }),
      ...read(secret, [1, 2, 3, 4]),
    ]);
    expect(error).toBeNull();
    await begin();
    const used = async () => (await ask<{ files: (DreamSourceEntry & { days: number })[] }>("/used")).body.files;
    expect((await used()).map((f) => [f.id, f.kind, f.title, f.days])).toEqual([[often, "document", "Often", 3], [twice, "document", "Twice", 2]]);
    const more = await admin.from("user_analytics_events").insert(read(once, [2, 3, 4, 5], { action: "hook.read", provider: null, channel: "hook" }));
    expect(more.error).toBeNull();
    expect((await used())[0]).toMatchObject({ id: once, days: 5 });
  }, 60_000);

  it("lists more than one answer holds, each file once", async () => {
    const { vault, begin, ask, list } = await setup();
    const made = await db().from("documents").insert(Array.from({ length: 205 }, (_, i) => ({ title: `Many ${i}`, content: "x", owner_id: owner, path: `n/${i}.md`, vault_id: vault.id })));
    if (made.error) throw made.error;
    await begin();
    const first = await list();
    const rest = await list(`?after=${first.next}`);
    expect([first.files.length, rest.files.length, rest.next]).toEqual([200, 5, null]);
    expect(new Set([...first.files, ...rest.files].map((f) => f.id)).size).toBe(205);
    const changed = (await ask<{ files: object[]; next: string }>("/changes")).body;
    expect((await ask<{ files: object[]; next: null }>(`/changes?after=${changed.next}`)).body).toMatchObject({ files: { length: 5 }, next: null });
  }, 60_000);

  it("says what changed since the last run, and why a file cannot be read", async () => {
    const { vault, write, edit, begin, changes } = await setup();
    const [a, b, c, d] = [await write("A", "1"), await write("B", "1"), await write("C", "1"), await write("D", "1")];
    const tab = (await S.createTab(c)).id;
    await begin();
    expect(await changes()).toEqual({ [a]: "changed", [b]: "changed", [c]: "changed", [d]: "changed", [tab]: "changed" });

    // Changed again during the run: it is the next run's too. So is one this run could not read.
    await edit(a, "2");
    const done = await db().rpc("done_dream_changes", { vault: vault.id, failed: [b] });
    expect(done.error).toBeNull();
    await S.renameDocument(d, "Dee");
    await S.setDocumentPath(c, "Private/C.md");
    await begin();
    // A tab goes where its document goes.
    expect(await changes()).toEqual({ [a]: "changed", [b]: "changed", [c]: "refused", [tab]: "refused", [d]: "changed" });
    await db().rpc("done_dream_changes", { vault: vault.id, failed: [] });
    await begin();
    expect(await changes()).toEqual({});

    const page = crypto.randomUUID();
    await S.saveDreamPage(vault.id, { id: page, title: "P", content: "A page.", path: "dream/p.md" });
    await S.deleteDocument(a);
    await db().from("documents").delete().eq("id", b);
    const elsewhere = await S.createVault({ name: `Other ${run}`, owner_id: owner });
    await db().from("documents").update({ vault_id: elsewhere.id }).eq("id", d);
    await begin();
    expect(await changes()).toEqual({ [page]: "changed", [a]: "deleted", [b]: "deleted", [d]: "refused" });
    await S.deleteDreamPage(vault.id, page);
    await begin();
    expect((await changes())[page]).toBe("deleted");
  }, 60_000);

  it("does not send a document back for the dream's own correction, only for a person's change", async () => {
    const { vault, write, edit, begin } = await setup();
    const text = (n: string) => `Seats cost ${n}.\n\nTrials last 7 days.`;
    const correct = (id: string, quote: string, insert: string) => S.editAsDream(vault.id, id, { quote, insert });
    const waiting = async () => {
      const { data, error } = await db().from("dream_changes").select("doc_id").eq("vault_id", vault.id);
      if (error) throw error;
      return data.map((row) => row.doc_id as string).sort();
    };
    const end = async (failed: string[] = []) => {
      const { error } = await db().rpc("done_dream_changes", { vault: vault.id, failed });
      if (error) throw error;
      return waiting();
    };
    const old = await write("Old", text("1"));
    await begin();
    expect(await end()).toEqual([]);

    const [read, unread, before, after, renamed] = await Promise.all(["Read", "Unread", "Before", "After", "Renamed"].map((title) => write(title, text("1"))));
    await begin();
    // Two corrections of one document, and one of a document that was not on the list.
    expect(await correct(read, "Seats cost 1.", "Seats cost 2.")).toBe("edited");
    expect(await correct(read, "Trials last 7 days.", "Trials last 14 days.")).toBe("edited");
    expect(await correct(old, "Seats cost 1.", "Seats cost 2.")).toBe("edited");
    expect(await correct(unread, "Seats cost 1.", "Seats cost 2.")).toBe("edited");
    // A person changed these during the run: before the correction, or after it.
    await edit(before, `${text("1")}\n\nMine.`);
    expect(await correct(before, "Seats cost 1.", "Seats cost 2.")).toBe("edited");
    expect(await correct(after, "Seats cost 1.", "Seats cost 2.")).toBe("edited");
    await edit(after, `${text("2")}\n\nMine.`);
    expect(await correct(renamed, "Seats cost 1.", "Seats cost 2.")).toBe("edited");
    await S.renameDocument(renamed, "Another name");
    // The run did not get to `unread`, so the next one reads it.
    expect(await end([unread])).toEqual([unread, before, after, renamed].sort());

    await begin();
    expect(await end()).toEqual([]);
    await edit(read, "Rewritten.");
    expect(await waiting()).toEqual([read]);
  }, 60_000);

  it("keeps a document on the list when a person changes it while the dream corrects it", async () => {
    const { vault, write, begin } = await setup();
    const { forgetOwnEdit, listedAt } = await import("../src/server/dream-changes");
    const listed = async (id: string) => (await db().from("dream_changes").select("seq, taken").eq("doc_id", id).maybeSingle()).data as { seq: number; taken: number | null } | null;
    const change = async (id: string, content: string) => {
      const { error } = await db().from("documents").update({ content }).eq("id", id);
      if (error) throw error;
    };
    const [taken, unlisted] = [await write("Taken", "One."), await write("Unlisted", "One.")];
    await begin();
    await db().from("dream_changes").delete().eq("doc_id", unlisted);
    for (const id of [taken, unlisted]) {
      const place = (await listedAt(vault.id, id))!;
      await change(id, "Two, by the dream.");
      // The person's edit lands between the look at the text and the change of the list.
      await forgetOwnEdit(vault.id, id, place, async () => {
        await change(id, "Three, by a person.");
        return true;
      });
      const now = (await listed(id))!;
      expect(now.taken).not.toBe(now.seq);
      // It is a person's now, so the dream's next correction leaves it on the list.
      expect(await listedAt(vault.id, id)).toBeNull();
      await S.editAsDream(vault.id, id, { quote: "Three", insert: "Four" });
      expect(await listedAt(vault.id, id)).toBeNull();
    }
  }, 60_000);

  it("lists the dream's pages, and says which names are not for a new one", async () => {
    const { vault, begin, ask } = await setup();
    const page = (title: string, content: string) => {
      const id = crypto.randomUUID();
      return S.saveDreamPage(vault.id, { id, title, content, path: `dream/${title}.md` }).then(() => id);
    };
    const [kept, moved, gone] = [await page("trial", "14 days."), await page("old", "This page moved to [[trial]]."), await page("gone", "x")];
    await S.deleteDreamPage(vault.id, gone);
    await begin();
    const { files, next } = (await ask<{ files: (DreamSourceEntry & { deleted?: true })[]; next: string | null }>("/pages")).body;
    expect(next).toBeNull();
    expect(Object.fromEntries(files.map((f) => [f.id, f.deleted]))).toEqual({ [kept]: undefined, [moved]: true, [gone]: true });
    expect(files.find((f) => f.id === kept)).toMatchObject({ kind: "page", title: "trial", path: "dream/trial.md", opens: "14 days." });
    const last = (await db().from("documents").select("id").eq("vault_id", vault.id).eq("is_dream", true).order("id")).data!.at(-1)!.id;
    expect((await ask(`/pages?after=${last}`)).body).toEqual({ files: [], next: null });
    expect((await ask("/pages?after=x")).status).toBe(400);
    expect((await ask("/pages", undefined, `${vault.id}.wrong`)).status).toBe(401);
  }, 60_000);

  it("says with a document what is still open about it", async () => {
    const { vault, write, begin, read } = await setup();
    const [a, b] = [await write("A", "The office is Riga."), await write("B", "The office is Oslo.")];
    await begin();
    const row = { vault_id: vault.id, finding_id: "f1", kind: "conflict", doc_id: a, quote: "The office is Riga.", other_id: b, other_quote: "The office is Oslo.", reason: "They differ.", state: "open" };
    expect((await db().from("dream_findings").insert(row)).error).toBeNull();
    expect((await read(b)).body.findings).toEqual([{ id: "f1", reason: "They differ.", quote: "The office is Oslo.", other: { id: a, quote: "The office is Riga." }, newer: null }]);
    // Where one replaced the other, each is told which.
    expect((await db().from("dream_findings").update({ kind: "outdated" }).eq("vault_id", vault.id)).error).toBeNull();
    const newer = async (id: string) => (await read(id)).body.findings?.map((f) => f.newer);
    expect([await newer(a), await newer(b)]).toEqual([["other"], ["this"]]);
    expect((await read(b, "?lines=1")).body).not.toHaveProperty("findings");
    // All of a document: an empty quote. A person who says it still holds is heard.
    expect((await db().from("dream_findings").update({ quote: "" }).eq("vault_id", vault.id)).error).toBeNull();
    expect((await read(a)).body).toMatchObject({ findings: [{ quote: "", newer: "other" }] });
    expect((await read(a)).body).not.toHaveProperty("holds");
    expect((await db().from("dream_findings").update({ state: "settled" }).eq("vault_id", vault.id)).error).toBeNull();
    expect((await read(a)).body).toMatchObject({ findings: [], holds: true });
    expect((await db().from("dream_findings").update({ state: "open", quote: "The office is Riga." }).eq("vault_id", vault.id)).error).toBeNull();
    // Not one with a document the run may not read any more.
    await S.setDocumentPath(a, "Private/A.md");
    expect((await read(b)).body.findings).toEqual([]);
  }, 60_000);

  it("finds the closest files, documents or pages, and none that is private", async () => {
    const { vault, write, begin, search, ask } = await setup();
    await write("Pricing", "The trial is 14 days.");
    await write("Plan", "A trial of the plan. Nothing else of note.");
    await write("Lunch", "Soup on Monday.");
    await write("Percent", "It is 100%_sure.");
    await write("\u5468\u62a5", "\u96c6\u7fa4\u9ed8\u8ba4\u7aef\u53e3\u662f 6443");
    await write("Secret", "The trial is 14 days, CANARY.", "Private");
    await S.saveDreamPage(vault.id, { id: crypto.randomUUID(), title: "Trial", content: "How long the trial is.", path: "dream/trial.md" });
    await S.saveDreamPage(vault.id, { id: crypto.randomUUID(), title: "Gone trial", content: "This page moved to [[trial]].", path: "dream/gone.md" });
    await begin();
    const found = await search("trial 14 days");
    expect(found[0]).toBe("Pricing");
    expect(found.sort()).toEqual(["Plan", "Pricing", "Trial"]);
    expect(await search("trial 14 days", { limit: 1 })).toEqual(["Pricing"]);
    expect(await search("trial", { kind: "page" })).toEqual(["Trial"]);
    expect((await search("trial", { kind: "document" })).sort()).toEqual(["Plan", "Pricing"]);
    // Characters the database would read as "anything" are only themselves.
    expect(await search("100%_sure")).toEqual(["Percent"]);
    expect(await search("\u9ed8\u8ba4\u7aef\u53e3\u591a\u5c11")).toEqual(["\u5468\u62a5"]);
    expect(await search("CANARY")).toEqual([]);
    expect(await search("?!")).toEqual([]);
    expect((await ask<{ files: DreamSourceEntry[] }>("/search", { query: "soup" })).body.files).toMatchObject([{ kind: "document", path: "Knowledge/Lunch.md", opens: "Soup on Monday." }]);
  }, 60_000);

  it("reads a file whole or in part, as it is or as it was, and its history", async () => {
    const { vault, write, edit, begin, read, ask } = await setup();
    const id = await write("Plan", "one\n\ntwo\n\nthree");
    await begin();
    const { findings, ...first } = (await read(id)).body;
    expect(findings).toEqual([]);
    expect(first).toMatchObject({ id, kind: "document", title: "Plan", text: "one\n\ntwo\n\nthree" });
    expect(first).not.toHaveProperty("acceptedText");
    expect((await read(id, "?from=3&lines=1")).body).toEqual({ ...first, text: "two", lines: 5 });
    expect((await read(id, "?from=5")).body.text).toBe("three");
    expect((await read(id, "?lines=1")).body.text).toBe("one");
    expect((await read(id, "?from=99")).body).toMatchObject({ text: "", lines: 5 });

    await edit(id, "one\n\n2\n\nthree");
    const now = (await read(id)).body;
    expect(now).toMatchObject({ text: "one\n\n2\n\nthree", acceptedText: "one\n\ntwo\n\nthree" });
    expect((await read(id, "?from=1&lines=1")).body).toMatchObject({ text: "one", unaccepted: true });
    expect((await read(id, `?version=${first.version}`)).body).toMatchObject({ text: first.text, version: first.version });
    expect((await read(id, "?version=1-0123456789abcdef")).status).toBe(404);

    const { events, older } = (await ask<{ events: { kind: string; actor: { name: string }; fields: { version: number } }[]; older?: number }>(`/files/${id}/history`)).body;
    expect(older).toBeUndefined();
    expect(events.at(-1)).toMatchObject({ kind: "doc.edited", actor: { name: "Person" } });
    expect((await read(id, `?version=${events[0].fields.version}`)).body.text).toBe(first.text);
    expect((await ask<{ events: object[] }>(`/files/${id}/history?before=1`)).body.events).toHaveLength(1);

    const page = crypto.randomUUID();
    await S.saveDreamPage(vault.id, { id: page, title: "P", content: "A page.", path: "dream/p.md" });
    expect((await read(page)).body).toMatchObject({ id: page, kind: "page", text: "A page." });
    await S.saveDreamPage(vault.id, { id: page, title: "P", content: "This page moved to [[q]].", path: "dream/p.md" });
    expect((await read(page)).status).toBe(404);
    await S.deleteDreamPage(vault.id, page);
    expect((await read(page)).status).toBe(410);

    // Made private, its past is refused with it.
    await S.setDocumentPath(id, "Private/Plan.md");
    for (const query of ["", `?version=${first.version}`, "/history"]) expect((await read(id, query)).status).toBe(404);
    await S.setDocumentPath(id, "Knowledge/Plan.md");
    await S.deleteDocument(id);
    expect((await read(id)).status).toBe(410);
  }, 60_000);
});
