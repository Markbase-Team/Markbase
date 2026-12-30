import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { configureSupabase } from "@markbase/server/supabase";
import { acceptedMarkdown, getMarkdown, setMarkdown, INDEX_PATH, READY_MADE } from "@markbase/shared/docs";
import { serveSource } from "./source-server";
import { limitRuns, unlimitedDreams } from "./unlimited-dreams";
import type { Actor } from "../src/server/auth";
import type { VaultRow } from "../src/server/vaults";

// A vault's dream when an agent does it (dream_run_limit), against a real
// Supabase and a real Markdream on this machine. Markdream's agent follows rules
// here: a line "- page/key: value" goes under a template's heading "page" as "key
// is value", "The
// trial is …" in two documents is reported when they differ, and what is open
// about a document that says "Both are right" is settled. Each request costs
// 0.10 dollars, and a conversation about 8 documents takes two. Runs only when
// SUPABASE_URL, SUPABASE_KEY, MARKDREAM_URL and MARKDREAM_API_KEY are set.

const { SUPABASE_URL: URL, SUPABASE_KEY: KEY, MARKDREAM_URL } = process.env;

describe.skipIf(!URL || !KEY || !MARKDREAM_URL)("a vault's dream that an agent does (live)", () => {
  const run = Date.now().toString(36);
  let admin: SupabaseClient;
  let S: typeof import("../src/server");
  let me: Actor;
  let owner: string;
  let source: string;
  let close: () => void;
  let limitAgain: () => Promise<void>;
  let stepsAgain: () => Promise<void>;
  const db = () => admin.schema("docs");

  beforeAll(async () => {
    configureSupabase(URL!, KEY!);
    admin = createClient(URL!, KEY!, { auth: { persistSession: false } });
    S = await import("../src/server");
    stepsAgain = await limitRuns(admin, 5);
    ({ url: source, close } = await serveSource());
    const account = await admin.auth.admin.createUser({ email: `agent-${run}@example.com`, password: `pw-${run}-Aa1!`, email_confirm: true });
    if (account.error) throw account.error;
    owner = account.data.user.id;
    me = { kind: "user", userId: owner, name: "Person" };
    // One account, many vaults: past its credit.
    limitAgain = await unlimitedDreams(admin, owner);
  }, 30_000);

  afterAll(async () => {
    close?.();
    await limitAgain?.();
    await stepsAgain?.();
    if (!owner) return;
    await db().from("documents").delete().eq("owner_id", owner);
    await db().from("vaults").delete().eq("owner_id", owner);
    await admin.auth.admin.deleteUser(owner);
  });

  async function setup() {
    const vault: VaultRow = await S.createVault({ name: `Agent ${run}`, owner_id: owner });
    const write = async (title: string, content: string) => (await S.createDocument({ title: title.split("/").at(-1)!, content, owner_id: owner, by: me, vault_id: vault.id, path: `Knowledge/${title}.md` })).id;
    const edit = (id: string, next: string) => S.editDocCrdt(id, "", { actor: me }, (doc) => setMarkdown(doc, next));
    const text = (id: string) => S.readDocCrdt(id, "", getMarkdown);
    const finish = async () => {
      for (;;) {
        const status = await S.checkDream(vault.id);
        if (status.state !== "running") return status;
        await new Promise((r) => setTimeout(r, 100));
      }
    };
    const dream = async () => {
      expect(await S.startDream(vault, source)).toMatchObject({ already: false });
      return finish();
    };
    const files = async () => {
      const { data, error } = await db().from("documents").select("id, path").eq("vault_id", vault.id).eq("is_dream", true).is("deleted_at", null).order("path");
      if (error) throw error;
      return new Map(await Promise.all(data.map(async (d) => [d.path as string, { id: d.id as string, text: await text(d.id) }] as const)));
    };
    /** What the next run will be told changed. */
    const waiting = async () => {
      const { data, error } = await db().from("dream_changes").select("doc_id").eq("vault_id", vault.id);
      if (error) throw error;
      return data.map((d) => d.doc_id as string);
    };
    return { vault, write, edit, text, dream, finish, files, waiting };
  }

  const cite = (title: string, id: string, key: string, value: string) => `- ${key} is ${value}. [${title}](${id}): "${key}: ${value}"`;

  it("writes only the index and the files people laid out, and follows what changes and what is deleted", async () => {
    const { vault, write, edit, dream, files, waiting } = await setup();
    expect(await S.startDream(vault, source)).toEqual({ refused: "nothing_to_read" });
    const fleet = await write("Fleet", "- gpu/host: H200\n- k3s/bind: public");
    const more = await write("More", "- gpu/count: 4");
    expect(await dream()).toMatchObject({ state: "idle", error: null });
    expect([...(await files()).keys()]).toEqual([INDEX_PATH]);

    // A template alone is a reason to dream, though it says nothing itself.
    await write("Wiki/_template/Machines", "---\nreaders: team\n---\n\n## gpu\n\n> The fleet.\n\n## k3s\n\n## disks");
    expect(await dream()).toMatchObject({ error: null });
    const made = await files();
    expect([...made.keys()].sort()).toEqual(["Knowledge/Wiki/Machines.md", INDEX_PATH].sort());
    const page = made.get("Knowledge/Wiki/Machines.md")!;
    expect(page.text).toMatch(/^## gpu\n\n[\s\S]+\n\n## k3s\n\n[\s\S]+\n\n## disks\n\nNothing found yet\.$/);
    for (const line of [cite("Fleet", fleet, "host", "H200"), cite("More", more, "count", "4"), cite("Fleet", fleet, "bind", "public")]) expect(page.text.split("\n")).toContain(line);
    expect(made.get(INDEX_PATH)!.text).toContain(`## Where to look\n\n- Wiki, read this first: [Machines](${page.id})`);
    expect(await waiting()).toEqual([]);

    // Nothing changed: nothing is asked, and nothing is written.
    await dream();
    expect(await files()).toEqual(made);

    await edit(fleet, "- gpu/host: B300");
    await S.deleteDocument(more);
    expect(await dream()).toMatchObject({ error: null });
    const now = (await files()).get("Knowledge/Wiki/Machines.md")!;
    expect(now.id).toBe(page.id);
    // Nobody has accepted the edit, so the file says so.
    expect(now.text).toContain(`- Not accepted yet: the line below.\n${cite("Fleet", fleet, "host", "B300")}`);
    expect(now.text).not.toMatch(/count|bind|H200/);
    expect(now.text).toContain("## k3s\n\nNothing found yet.");
    expect(await S.readDocCrdt(now.id, "", (doc) => acceptedMarkdown(doc, null))).toContain("host is H200");
  }, 60_000);

  it("keeps a list of every decision, however many there are", async () => {
    const { write, dream, files } = await setup();
    const [made] = READY_MADE.find((r) => r.name === "Decisions")!.files;
    await write(`Decisions/_template/${made.title}`, made.content);
    await write("Notes", Array.from({ length: 20 }, (_, i) => `- Decisions/choice ${i}: ${i}`).join("\n"));
    expect(await dream()).toMatchObject({ error: null });
    const { text } = (await files()).get("Knowledge/Decisions/Decisions made.md")!;
    expect(text.match(/^- choice \d+ is \d+\. \[Notes\]/gm)).toHaveLength(20);
    expect(text).toMatch(/^## Decisions\n[^]*\n## History\n\nNothing found yet\.$/);
  }, 60_000);

  it("does not make a file again that a person deleted, and keeps what they wrote in another", async () => {
    const { write, edit, dream, files } = await setup();
    await write("Fleet", "- gpu/host: H200\n- k3s/bind: public");
    await write("Wiki/_template/Gpu", "## gpu");
    await write("Wiki/_template/K3s", "## k3s");
    await dream();
    const made = await files();
    await S.deleteDocument(made.get("Knowledge/Wiki/K3s.md")!.id);
    const gpu = made.get("Knowledge/Wiki/Gpu.md")!;
    await edit(gpu.id, gpu.text.replace("## gpu\n\n", "## gpu\n\nAsk Sam first.\n\n"));
    await write("More", "- k3s/nodes: 3\n- gpu/count: 4");
    expect(await dream()).toMatchObject({ error: null });
    const now = await files();
    expect([...now.keys()].sort()).toEqual(["Knowledge/Wiki/Gpu.md", INDEX_PATH].sort());
    expect(now.get("Knowledge/Wiki/Gpu.md")!.text).toMatch(/^## gpu\n\nAsk Sam first\.\n(- (host is H200|count is 4)\. [^\n]+\n?){2}$/);
  }, 60_000);

  it("takes out of a file what a document said that was made private, before a run or during it", async () => {
    const { vault, write, dream, finish, files, waiting } = await setup();
    await write("Wiki/_template/People", "## people");
    const pay = await write("Pay", "- people/pay: CANARY");
    const office = await write("Keep", "- people/office: Riga");
    expect(await S.startDream(vault, source)).toMatchObject({ already: false });
    await S.setDocumentPath(pay, "Private/Pay.md");
    await finish();
    for (const file of (await files()).values()) expect(file.text).not.toContain("CANARY");

    const plan = await write("Plan", "- people/lead: SAMCANARY");
    await dream();
    const people = async () => (await files()).get("Knowledge/Wiki/People.md")!.text;
    expect(await people()).toContain("SAMCANARY");
    await S.setDocumentPath(plan, "Private/Plan.md");
    await dream();
    expect(await people()).toBe(`## people\n\n${cite("Keep", office, "office", "Riga")}`);
    expect(await waiting()).toEqual([]);
  }, 60_000);

  it("suggests a correction as a change a person can reject, and keeps a conflict open until it is settled", async () => {
    const { write, edit, text, dream } = await setup();
    const plan = await write("Plan", "The trial is 30 days.");
    await write("Decisions", "The trial is 14 days.");
    const [north, south] = [await write("North", "The office is Riga."), await write("South", "The office is Oslo.")];
    await dream();
    expect(await text(plan)).toBe("The trial is 14 days.");
    expect(await S.readDocCrdt(plan, "", (doc) => acceptedMarkdown(doc, null))).toBe("The trial is 30 days.");
    expect(await S.conflictsOf(north)).toMatchObject([{ other: { docId: south } }]);
    // A run that says nothing of it leaves it open.
    await write("Other", "Words.");
    await dream();
    expect(await S.conflictsOf(north)).toHaveLength(1);
    // One that read it again and says it is over takes it away.
    await edit(north, "The office is Riga.\n\nBoth are right.");
    await dream();
    expect(await S.conflictsOf(north)).toEqual([]);
  }, 60_000);

  it("stops at its spending limit, and the next run goes on with what is left", async () => {
    const { write, dream, files, waiting } = await setup();
    const template = await write("Wiki/_template/List", "## list");
    for (let i = 0; i < 5; i++) await write(`Doc ${i}`, `- list/key-${i}: ${i}`);
    // Enough to read the documents, not to fill in the file.
    await limitRuns(admin, 0.35);
    try {
      expect(await dream()).toMatchObject({ state: "idle", error: expect.stringContaining("spending limit") });
      expect(await waiting()).toEqual([template]);
    } finally {
      await limitRuns(admin, 5);
    }
    expect(await dream()).toMatchObject({ error: null });
    expect((await files()).get("Knowledge/Wiki/List.md")!.text.split("\n")).toHaveLength(7);
    expect(await waiting()).toEqual([]);
  }, 60_000);
});
