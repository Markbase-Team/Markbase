import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { configureSupabase } from "@markbase/server/supabase";
import { acceptedMarkdown, getMarkdown, INDEX_PATH, setMarkdown } from "@markbase/shared/docs";
import type { Actor } from "../src/server/auth";
import type { MarkdreamAgentResult } from "../src/server/markdream";
import type { DreamTemplate } from "../src/server";
import type { VaultRow } from "../src/server/vaults";
import { serveSource } from "./source-server";

// Files the dream fills in from people's templates (dream-templates.ts),
// against a real Supabase. The run is one its owner does, and the test is the
// owner's computer: it asks the vault what to fill in, and hands a result in.
// Runs only when SUPABASE_URL and SUPABASE_KEY are set.

const { SUPABASE_URL: URL, SUPABASE_KEY: KEY } = process.env;

describe.skipIf(!URL || !KEY)("files the dream fills in (live)", () => {
  const stamp = Date.now().toString(36);
  let admin: SupabaseClient;
  let S: typeof import("../src/server");
  let source: { url: string; close: () => void };
  let owner: string;
  let me: Actor;
  const db = () => admin.schema("docs");

  beforeAll(async () => {
    configureSupabase(URL!, KEY!);
    admin = createClient(URL!, KEY!, { auth: { persistSession: false } });
    S = await import("../src/server");
    source = await serveSource();
    const account = await admin.auth.admin.createUser({ email: `templates-${stamp}@example.com`, password: `pw-${stamp}-Aa1!`, email_confirm: true });
    if (account.error) throw account.error;
    owner = account.data.user.id;
    me = { kind: "user", userId: owner, name: "Person" };
  }, 30_000);

  afterAll(async () => {
    source?.close();
    if (!owner) return;
    await db().from("documents").delete().eq("owner_id", owner);
    await db().from("vaults").delete().eq("owner_id", owner);
    await admin.auth.admin.deleteUser(owner);
  });

  async function setup() {
    const vault: VaultRow = await S.createVault({ name: `Templates ${stamp}`, owner_id: owner });
    const write = async (path: string, content: string) => (await S.createDocument({ title: path.split("/").at(-1)!.replace(".md", ""), content, owner_id: owner, by: me, vault_id: vault.id, path })).id;
    const edit = (id: string, next: string) => S.editDocCrdt(id, "", { actor: me }, (doc) => setMarkdown(doc, next));
    const text = (id: string) => S.readDocCrdt(id, "", getMarkdown);
    const at = async (path: string) => {
      const { data, error } = await db().from("documents").select("id, is_dream").eq("vault_id", vault.id).eq("path", path).is("deleted_at", null).maybeSingle();
      if (error) throw error;
      return data as { id: string; is_dream: boolean } | null;
    };
    const waiting = async () => (await db().from("dream_changes").select("doc_id").eq("vault_id", vault.id)).data!.map((d) => d.doc_id as string);
    /** One run: what it is told to fill in and what changed, and what it hands in. */
    const dream = async (found: (templates: DreamTemplate[], changed: string[]) => Partial<MarkdreamAgentResult> | Promise<Partial<MarkdreamAgentResult>>) => {
      const started = await S.startOwnDream(vault);
      if (!("key" in started)) throw new Error("It did not start.");
      const ask = async <T>(path: string) => (await (await fetch(`${source.url}${path}`, { headers: { authorization: `Bearer ${started.key}` } })).json()) as T;
      const { templates } = await ask<{ templates: DreamTemplate[] }>("/templates");
      const { files } = await ask<{ files: { id: string; state: string }[] }>("/changes");
      const changed = files.filter((f) => f.state === "changed").map((f) => f.id);
      const result = { pages: [], findings: [], settled: [], done: files.map((f) => f.id), failed: [], endedBy: null, templates: templates.map((t) => t.id), ...(await found(templates, changed)) };
      while (!(await S.saveOwnDream(vault.id, started.run, { result, error: null, cost: 0 })));
      return { run: started.run, templates, changed };
    };
    return { vault, write, edit, text, at, waiting, dream };
  }

  const LAID_OUT = "---\nreaders: team\n---\n\n## Plans\n\n> Each with its price.\n\n## Trial";
  const cite = (id: string, quote: string) => `- ${quote} [Facts](${id}): "${quote}"`;
  const body = (plans: string, trial = "Nothing found yet.") => `## Plans\n\n${plans}\n\n## Trial\n\n${trial}`;

  it("makes the file beside the template, leads agents there first, and leaves later changes for a person", async () => {
    const { vault, write, edit, text, at, waiting, dream } = await setup();
    const facts = await write("Facts.md", "Team costs 20.");
    const template = await write("Wiki/_template/Pricing.md", LAID_OUT);
    await write("Wiki/_template/{customer}.md", "## Who");
    await write("Private/_template/Mine.md", "## Me");
    const first = await dream((templates) => {
      expect(templates).toEqual([{ id: template, title: "Pricing", text: LAID_OUT, path: "Wiki/Pricing.md", changed: true, page: expect.any(String), filled: null }]);
      return { filled: [{ template, text: body(cite(facts, "Team costs 20.")) }], start: [`- Prices: [Facts](${facts})`] };
    });
    // A template says no fact, so the run is not told of it as a document.
    expect(first.changed).toEqual([facts]);
    const file = (await at("Wiki/Pricing.md"))!;
    expect(file.is_dream).toBe(true);
    expect(await text(file.id)).toBe(body(cite(facts, "Team costs 20.")));
    expect(await text(template)).toBe(LAID_OUT);
    const index = (await at(INDEX_PATH))!.id;
    expect(await text(index)).toContain(`## Where to look\n\n- Wiki, read this first: [Pricing](${file.id})\n- Prices: [Facts](${facts})`);
    expect((await S.runOfVault(vault.id, first.run))!.changed_pages).toEqual([{ id: first.templates[0].page, status: "live" }]);
    expect(await waiting()).toEqual([]);

    await edit(facts, "Team costs 25.");
    const base = await text(file.id);
    const second = await dream((templates) => {
      expect(templates).toMatchObject([{ filled: base }]);
      expect(templates[0].changed).toBeUndefined();
      return { filled: [{ template, text: body(cite(facts, "Team costs 25.")), base }] };
    });
    expect(second.changed).toEqual([facts]);
    expect(await text(file.id)).toBe(body(cite(facts, "Team costs 25.")));
    expect(await S.readDocCrdt(file.id, "", (doc) => acceptedMarkdown(doc, "Person"))).toContain("Team costs 20.");
    expect((await text(index)).match(/read this first/g)).toHaveLength(1);

    // The template changed: the next run is told. What it did not come to waits for the one after.
    await edit(template, `${LAID_OUT}\n\n## More`);
    await dream((templates) => (expect(templates[0].changed).toBe(true), { templates: [], endedBy: "limit" }));
    expect(await waiting()).toEqual([template]);
    await dream((templates) => (expect(templates[0].changed).toBe(true), {}));
    expect(await waiting()).toEqual([]);
  }, 60_000);

  it("keeps the folders inside _template, with several templates in each", async () => {
    const { vault, write, text, at, dream } = await setup();
    const facts = await write("Facts.md", "Run deploy.");
    const paths = ["_template/Runbooks/Deploy.md", "_template/Runbooks/Overview.md", "Wiki/_template/Runbooks/Overview.md"];
    const ids: string[] = [];
    for (const path of paths) ids.push(await write(path, LAID_OUT));
    await dream((templates) => {
      expect(templates.map((t) => t.path).sort()).toEqual(["Runbooks/Deploy.md", "Runbooks/Overview.md", "Wiki/Runbooks/Overview.md"]);
      return { filled: templates.map((t) => ({ template: t.id, text: body(cite(facts, "Run deploy."), t.path) })) };
    });
    const made = await Promise.all(["Runbooks/Deploy.md", "Runbooks/Overview.md", "Wiki/Runbooks/Overview.md"].map(at));
    for (const [i, file] of made.entries()) expect(await text(file!.id)).toContain(["Runbooks/Deploy.md", "Runbooks/Overview.md", "Wiki/Runbooks/Overview.md"][i]);
    for (const id of ids) expect(await text(id)).toBe(LAID_OUT);
    const index = await text((await at(INDEX_PATH))!.id);
    expect(index).toMatch(/- Runbooks, read this first: \[(Deploy|Overview)\]\([^)]+\), \[(Deploy|Overview)\]/);
    expect(index).toContain(`- Wiki/Runbooks, read this first: [Overview](${made[2]!.id})`);
    expect((await S.livePages(vault.id)).length).toBe(4);
  }, 60_000);

  it("takes out what a document said that was made private, and keeps the file", async () => {
    const { write, text, at, dream } = await setup();
    const [facts, other] = [await write("Facts.md", "Team costs 20."), await write("Other.md", "Trial is 14 days.")];
    const template = await write("Wiki/_template/Pricing.md", LAID_OUT);
    await dream(() => ({ filled: [{ template, text: body(cite(facts, "Team costs 20."), cite(other, "Trial is 14 days.")) }] }));
    const { id } = (await at("Wiki/Pricing.md"))!;
    await S.setDocumentPath(facts, "Private/Facts.md");
    await dream(() => ({}));
    expect(await text(id)).toBe(body("Nothing found yet.", cite(other, "Trial is 14 days.")));
    // Even when nothing is left at all.
    await S.setDocumentPath(other, "Private/Other.md");
    await dream(() => ({}));
    expect([(await at("Wiki/Pricing.md"))?.id, await text(id)]).toEqual([id, body("Nothing found yet.")]);
  }, 60_000);

  it("leaves alone a file a person deleted, a place that is theirs, and a template that went away", async () => {
    const { write, at, dream } = await setup();
    await write("Facts.md", "Team costs 20.");
    const mine = await write("Wiki/Taken.md", "Mine.");
    await write("Wiki/_template/Taken.md", LAID_OUT);
    const template = await write("Wiki/_template/Pricing.md", LAID_OUT);
    const going = await write("Wiki/_template/Going.md", LAID_OUT);
    await dream(async (templates) => {
      expect(templates.map((t) => t.path)).toEqual(["Wiki/Going.md", "Wiki/Pricing.md"]);
      await S.deleteDocument(going);
      return { filled: [{ template, text: body("") }, { template: going, text: body("") }] };
    });
    expect([await at("Wiki/Going.md"), (await at("Wiki/Taken.md"))?.id]).toEqual([null, mine]);
    await S.deleteDocument((await at("Wiki/Pricing.md"))!.id);
    expect((await dream(() => ({}))).templates).toEqual([]);
    expect(await at("Wiki/Pricing.md")).toBeNull();
  }, 60_000);
});
