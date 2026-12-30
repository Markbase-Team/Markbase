import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { configureSupabase } from "@markbase/server/supabase";
import { acceptedMarkdown, getMarkdown, INDEX_PATH, NEW_TEMPLATE, setMarkdown } from "@markbase/shared/docs";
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
  const body = (plans: string, trial = "") => [plans && `## Plans\n\n${plans}`, trial && `## Trial\n\n${trial}`].filter(Boolean).join("\n\n");

  it("makes the file beside the template, leads agents there first, and leaves later changes for a person", async () => {
    const { vault, write, edit, text, at, waiting, dream } = await setup();
    const facts = await write("Facts.md", "Team costs 20.");
    const template = await write("dream/Template/Pricing.md", LAID_OUT);
    await write("dream/Template/{customer}.md", "## Who");
    await write("Private/Template/Mine.md", "## Me");
    // Nobody has written in this one yet.
    await write("dream/Template/New.md", NEW_TEMPLATE);
    const first = await dream((templates) => {
      expect(templates).toEqual([{ id: template, title: "Pricing", text: LAID_OUT, path: "dream/Pricing.md", changed: true, page: expect.any(String), filled: null }]);
      return { filled: [{ template, text: body(cite(facts, "Team costs 20.")) }], start: [`- Prices: [Facts](${facts})`] };
    });
    // A template says no fact, so the run is not told of it as a document.
    expect(first.changed).toEqual([facts]);
    const file = (await at("dream/Pricing.md"))!;
    expect(file.is_dream).toBe(true);
    expect(await text(file.id)).toBe(body(cite(facts, "Team costs 20.")));
    expect(await text(template)).toBe(LAID_OUT);
    const index = (await at(INDEX_PATH))!.id;
    expect(await text(index)).toContain(`## Where to look\n\n- Read this first: [Pricing](${file.id})\n- Prices: [Facts](${facts})`);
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
    expect((await text(index)).match(/read this first/gi)).toHaveLength(1);

    // The template changed: the next run is told. What it did not come to waits for the one after.
    await edit(template, `${LAID_OUT}\n\n## More`);
    await dream((templates) => (expect(templates[0].changed).toBe(true), { templates: [], endedBy: "limit" }));
    expect(await waiting()).toEqual([template]);
    await dream((templates) => (expect(templates[0].changed).toBe(true), {}));
    expect(await waiting()).toEqual([]);
  }, 60_000);

  it("keeps the folders among the templates, with several in each", async () => {
    const { vault, write, text, at, dream } = await setup();
    const facts = await write("Facts.md", "Run deploy.");
    const places = ["Runbooks/Deploy.md", "Runbooks/Overview.md", "Overview.md"];
    const ids: string[] = [];
    for (const place of places) ids.push(await write(`dream/Template/${place}`, LAID_OUT));
    await dream((templates) => {
      expect(templates.map((t) => t.path).sort()).toEqual(places.map((p) => `dream/${p}`).sort());
      return { filled: templates.map((t) => ({ template: t.id, text: body(cite(facts, "Run deploy."), t.path) })) };
    });
    const made = await Promise.all(places.map((p) => at(`dream/${p}`)));
    for (const [i, file] of made.entries()) expect(await text(file!.id)).toContain(`dream/${places[i]}`);
    for (const id of ids) expect(await text(id)).toBe(LAID_OUT);
    const index = await text((await at(INDEX_PATH))!.id);
    expect(index).toContain(`- Runbooks, read this first: [Deploy](${made[0]!.id}), [Overview](${made[1]!.id})`);
    expect(index).toContain(`- Read this first: [Overview](${made[2]!.id})`);
    expect((await S.livePages(vault.id)).length).toBe(4);
  }, 60_000);

  it("are everyone's in a team's vault, and private again when a vault becomes one", async () => {
    const { vault, write, at } = await setup();
    await write("dream/Template/Mine.md", LAID_OUT);
    const { error } = await db().rpc("make_team_vault", { vault: vault.id, owner, share: [] });
    if (error) throw error;
    expect((await at("Private/Template/Mine.md"))?.is_dream).toBe(false);
    const theirs = await write("dream/Template/Ours.md", LAID_OUT);
    const mate = await admin.auth.admin.createUser({ email: `mate-${stamp}@example.com`, password: `pw-${stamp}-Aa1!`, email_confirm: true });
    if (mate.error) throw mate.error;
    try {
      const joined = await db().from("vault_members").insert({ vault_id: vault.id, user_id: mate.data.user.id });
      if (joined.error) throw joined.error;
      expect(await S.getDocAccess(theirs, mate.data.user.id)).toBeTruthy();
      expect(await S.getDocAccess((await at("Private/Template/Mine.md"))!.id, mate.data.user.id)).toBeNull();
      expect((await S.dreamTemplates(vault.id)).map((t) => t.path)).toEqual(["dream/Ours.md"]);
    } finally {
      await admin.auth.admin.deleteUser(mate.data.user.id);
    }
  }, 60_000);

  it("takes out what a document said that was made private, and keeps the file", async () => {
    const { vault, write, text, at, dream } = await setup();
    const [facts, other] = [await write("Facts.md", "Team costs 20."), await write("Other.md", "Trial is 14 days.")];
    const template = await write("dream/Template/Pricing.md", LAID_OUT);
    await dream(() => ({ filled: [{ template, text: body(cite(facts, "Team costs 20."), cite(other, "Trial is 14 days.")) }] }));
    const { id } = (await at("dream/Pricing.md"))!;
    await S.setDocumentPath(facts, "Private/Facts.md");
    await dream(() => ({}));
    expect(await text(id)).toBe(body("", cite(other, "Trial is 14 days.")));
    // Even when nothing is left at all, but no index leads there then.
    await S.setDocumentPath(other, "Private/Other.md");
    await dream(() => ({}));
    expect([(await at("dream/Pricing.md"))?.id, await text(id)]).toEqual([id, ""]);
    expect((await (await import("../src/server/dream-templates")).filledLines(vault.id)).ids).toEqual([]);
  }, 60_000);

  it("leaves alone a file a person deleted, a place that is theirs, and a template that went away", async () => {
    const { write, at, dream } = await setup();
    await write("Facts.md", "Team costs 20.");
    const mine = await write("dream/Taken.md", "Mine.");
    await write("dream/Template/Taken.md", LAID_OUT);
    const template = await write("dream/Template/Pricing.md", LAID_OUT);
    const going = await write("dream/Template/Going.md", LAID_OUT);
    await dream(async (templates) => {
      expect(templates.map((t) => t.path)).toEqual(["dream/Going.md", "dream/Pricing.md"]);
      await S.deleteDocument(going);
      return { filled: [{ template, text: body("- Twenty.") }, { template: going, text: body("- Twenty.") }] };
    });
    expect([await at("dream/Going.md"), (await at("dream/Taken.md"))?.id]).toEqual([null, mine]);
    await S.deleteDocument((await at("dream/Pricing.md"))!.id);
    expect((await dream(() => ({}))).templates).toEqual([]);
    expect(await at("dream/Pricing.md")).toBeNull();
  }, 60_000);
});
