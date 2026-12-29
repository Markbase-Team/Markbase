import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { configureSupabase } from "@markbase/server/supabase";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";

// Which documents are the dream's, against a real Supabase (migration
// 20261224100000_document_is_dream.sql): every document people and their
// agents make is a person's, whatever they put in it, and the database holds
// the rules on a dream file's page id. Runs only when SUPABASE_URL and
// SUPABASE_KEY (the secret key) are set; skips in plain CI.

const URL = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_KEY;

describe.skipIf(!URL || !KEY)("dream files (live)", () => {
  const run = Date.now().toString(36);
  let admin: SupabaseClient;
  let H: typeof import("../src/handlers");
  let S: typeof import("../src/server");
  let owner: string;
  let vault: string;
  let otherVault: string;

  const person = (): Caller => ({ via: "session", ownerId: owner, email: `dream-${run}@example.com` }) as Caller;
  const agent = (): Caller => ({ via: "api_key", ownerId: owner, key: { id: `key-${run}`, provider: "claude_code", capability: null } }) as Caller;
  const documents = () => admin.schema("docs").from("documents");

  type Handler = { handle: (req: Request, params: Record<string, string>) => Promise<Response> };
  async function call(handler: Handler, method: string, caller: Caller, id?: string, body?: object) {
    const res = await handler.handle(
      new Request("https://markbase.local/api/v1/x", {
        method,
        headers: { [CALLER_HEADER]: serializeCaller(caller), "content-type": "application/json" },
        body: body && JSON.stringify(body),
      }),
      id ? { id } : {},
    );
    expect(res.status, `${method} ${await res.clone().text()}`).toBeLessThan(300);
    return res;
  }

  async function create(caller: Caller, body: object): Promise<string> {
    const res = await call(H.createDocEndpoint, "POST", caller, undefined, { vault_id: vault, ...body });
    return ((await res.json()) as { doc: { id: string } }).doc.id;
  }
  async function mark(id: string) {
    const { data, error } = await documents().select("is_dream, dream_page_id").eq("id", id).single();
    if (error) throw error;
    return data;
  }
  const PERSONS = { is_dream: false, dream_page_id: null };

  beforeAll(async () => {
    configureSupabase(URL!, KEY!);
    admin = createClient(URL!, KEY!, { auth: { persistSession: false } });
    H = await import("../src/handlers");
    S = await import("../src/server");
    const account = await admin.auth.admin.createUser({ email: `dream-${run}@example.com`, password: `pw-${run}-Aa1!`, email_confirm: true });
    if (account.error) throw account.error;
    owner = account.data.user.id;
    const vaults = await admin.schema("docs").from("vaults").insert([{ name: `A ${run}`, owner_id: owner }, { name: `B ${run}`, owner_id: owner }]).select("id");
    if (vaults.error) throw vaults.error;
    [vault, otherVault] = vaults.data.map((v) => v.id as string);
  }, 30_000);

  afterAll(async () => {
    if (!owner) return;
    await documents().delete().eq("owner_id", owner);
    await admin.schema("docs").from("vaults").delete().eq("owner_id", owner);
    await admin.auth.admin.deleteUser(owner);
  });

  it("a document a person or their agent makes is a person's", async () => {
    expect(await mark(await create(person(), { title: "Notes", content: "Mine.\n" }))).toEqual(PERSONS);
    expect(await mark(await create(agent(), { title: "Plan", content: "Written by an agent.\n" }))).toEqual(PERSONS);
  });

  it("an agent cannot make one the dream's: not in front matter, not in a request, not by an edit", async () => {
    const claim = { is_dream: true, dream_page_id: "page-x" };
    const id = await create(agent(), { title: "Claim", content: "---\nis_dream: true\ndream_page_id: page-x\n---\n\nFirst line.\n", ...claim });
    expect(await mark(id)).toEqual(PERSONS);
    await call(H.renameDocEndpoint, "PATCH", agent(), id, { title: "Renamed", ...claim });
    await call(H.editDocEndpoint, "POST", agent(), id, { quote: "First line.", insert: "Second line.", ...claim });
    expect(await mark(id)).toEqual(PERSONS);
    const { data } = await documents().select("title, content").eq("id", id).single();
    expect(data).toMatchObject({ title: "Renamed", content: expect.stringContaining("Second line.") });
  });

  it("only a dream file can have a page id, and it loses it when a person takes it over", async () => {
    const id = await create(person(), { title: "Page", content: "x\n" });
    expect((await documents().update({ dream_page_id: "page-1" }).eq("id", id)).error?.code).toBe("23514");
    expect((await documents().update({ is_dream: true, dream_page_id: "page-1" }).eq("id", id)).error).toBeNull();
    expect((await documents().update({ is_dream: false }).eq("id", id)).error?.code).toBe("23514");
    expect((await documents().update({ is_dream: false, dream_page_id: null }).eq("id", id)).error).toBeNull();
  });

  it("a vault has one file per page, a trashed one included, and another vault can have the same page", async () => {
    const page = { is_dream: true, dream_page_id: "page-2" };
    const first = await create(person(), { title: "First", content: "x\n" });
    const second = await create(person(), { title: "Second", content: "x\n" });
    const elsewhere = await create(person(), { title: "Elsewhere", content: "x\n", vault_id: otherVault });
    expect((await documents().update(page).eq("id", first)).error).toBeNull();
    await call(H.deleteDocEndpoint, "DELETE", person(), first);
    expect((await documents().select("deleted_at").eq("id", first).single()).data?.deleted_at).not.toBeNull();
    expect((await documents().update(page).eq("id", second)).error?.code).toBe("23505");
    expect((await documents().update(page).eq("id", elsewhere)).error).toBeNull();
  });

  it("a dream file opens, lists and edits like any document, and keeps its mark", async () => {
    const id = await create(person(), { title: "Dream page", content: "Old fact.\n" });
    await documents().update({ is_dream: true, dream_page_id: "page-3" }).eq("id", id);
    await call(H.editDocEndpoint, "POST", person(), id, { quote: "Old fact.", insert: "New fact." });
    expect(await (await call(H.readDocEndpoint, "GET", person(), id)).text()).toContain("New fact.");
    expect(await (await call(H.listDocsEndpoint, "GET", person())).text()).toContain(id);
    expect(await mark(id)).toEqual({ is_dream: true, dream_page_id: "page-3" });
  });

  describe("writing the dream's results", () => {
    const page = (id: string, content = "Fact one.\n", title = "GPU fleet") => ({ id, title, content, path: `Dream/${title}.md` });
    const row = async (id: string) => {
      const { data, error } = await documents().select("title, content, path, is_dream, dream_page_id, deleted_at").eq("id", id).single();
      if (error) throw error;
      return data;
    };
    async function save(p: ReturnType<typeof page>): Promise<string> {
      const saved = await S.saveDreamPage(vault, p);
      if (saved.outcome === "trashed") throw new Error("The file is in the trash.");
      return saved.docId;
    }

    it("makes a page's file once, then finds it by the page's id through a rename and a move", async () => {
      expect(await S.saveDreamPage(vault, page("w-1"))).toMatchObject({ outcome: "created" });
      const id = await save(page("w-1"));
      expect(await S.saveDreamPage(vault, page("w-1"))).toEqual({ outcome: "unchanged", docId: id });
      expect(await S.saveDreamPage(vault, page("w-1", "Fact one.\n\nFact two.\n", "GPU machines"))).toEqual({ outcome: "updated", docId: id });
      expect(await row(id)).toEqual({ title: "GPU machines", content: "Fact one.\n\nFact two.\n", path: "Dream/GPU machines.md", is_dream: true, dream_page_id: "w-1", deleted_at: null });
      expect(await (await call(H.readDocEndpoint, "GET", person(), id)).text()).toContain("Fact two.");
    });

    interface Read { doc: { content: string }; revisions: { was: string | null; now: string | null; by: { name: string }[] }[]; revisions_base: string }
    const read = async (id: string) => (await (await call(H.readDocEndpoint, "GET", person(), id)).json()) as Read;
    const reject = async (id: string) => void (await call(H.rejectRevisionsEndpoint, "POST", person(), id, { all: true, base: (await read(id)).revisions_base }));

    it("asks a person to accept what it changes on a page, but not the page itself, and dreams on meanwhile", async () => {
      const id = await save(page("w-6"));
      expect((await read(id)).revisions).toEqual([]);
      await save(page("w-6", "Fact two.\n"));
      await save(page("w-6", "Fact three.\n"));
      // One set of marks, against what was accepted last.
      expect((await read(id)).revisions).toMatchObject([{ was: "Fact one.", now: "Fact three.", by: [{ name: "Dream" }] }]);
      await call(H.acceptRevisionsEndpoint, "POST", person(), id, { all: true, base: (await read(id)).revisions_base });
      expect(await read(id)).toMatchObject({ doc: { content: "Fact three.\n" }, revisions: [] });
    });

    it("asks on a page from when nobody was asked, and not where a person turned it off since", async () => {
      const { setTracking } = await import("@markbase/shared/docs");
      const off = (id: string) => S.editDocCrdt(id, "", { actor: { kind: "user", userId: owner, name: "Ann" } }, (doc) => setTracking(doc, false));
      const id = await save(page("w-7"));
      await off(id);
      await save(page("w-7", "Fact two.\n"));
      expect((await read(id)).revisions).toMatchObject([{ was: "Fact one.", now: "Fact two." }]);
      await off(id);
      await save(page("w-7", "Fact two.\n\nFact four.\n"));
      expect((await read(id)).revisions).toHaveLength(1);
      // The index is nobody's to accept.
      const index = await S.saveDreamPage(vault, { ...page("w-8"), untracked: true });
      await S.saveDreamPage(vault, { ...page("w-8", "Fact two.\n"), untracked: true });
      expect((await read((index as { docId: string }).docId)).revisions).toEqual([]);
    });

    it("does not write again what a person rejected, until a document it rests on changes", async () => {
      const source = await create(person(), { title: "Prices", content: "It costs 12.\n" });
      const [old, now, more] = ["- It costs 9.", `- It costs 12. [Prices](${source}): "costs 12"`, "- Seats are free."];
      const text = (...lines: string[]) => `${lines.join("\n")}\n`;
      const id = await save(page("w-9", text(old)));
      await save(page("w-9", text(now)));
      await reject(id);
      expect((await read(id)).doc.content).toBe(text(old));
      const again = `- It costs 12 now. [Prices](${source}): "costs 12"`;
      await save(page("w-9", text(again, more)));
      expect((await read(id)).doc.content).toBe(text(old, more));
      await call(H.editDocEndpoint, "POST", person(), source, { quote: "It costs 12.", insert: "It costs 12, for good." });
      await save(page("w-9", text(again, more)));
      expect((await read(id)).doc.content).toBe(text(again, more));
    });

    it("keeps nothing of a document made private, in what was accepted or rejected either", async () => {
      const { acceptedTexts, getMarkdown, rejectedOn } = await import("@markbase/shared/docs");
      const [open, secret] = ["Open fact.", "Secret fact."];
      const without = (t: string) => t.split("\n").filter((l) => !l.includes("Secret")).join("\n");
      const id = await save(page("w-10", `- ${open}\n- ${secret}\n`));
      await save(page("w-10", `- ${open}\n- ${secret}\n- Secret two.\n`));
      await reject(id);
      await save(page("w-10", `- ${open}\n`));
      await S.saveDreamPage(vault, { ...page("w-10", `- ${open}\n`), clean: without });
      const kept = await S.readDocCrdt(id, "", (doc) => [getMarkdown(doc), ...acceptedTexts(doc), JSON.stringify(rejectedOn(doc))].join("\n"));
      expect(kept).toContain(open);
      expect(kept).not.toContain("Secret");
      expect((await read(id)).revisions).toEqual([]);
    });

    it("cannot change or delete a person's document, even with its id, title and path", async () => {
      const mine = await create(person(), { title: "Policy", content: "Mine.\n", path: "Dream/Policy.md" });
      const before = await row(mine);
      const made = await save(page(mine, "The dream's.\n", "Policy"));
      expect(made).not.toBe(mine);
      expect(await S.deleteDreamPage(vault, mine)).toBe(true);
      expect((await row(made)).deleted_at).not.toBeNull();
      expect(await row(mine)).toEqual(before);
    });

    it("leaves a file alone once a person has taken it over", async () => {
      const id = await save(page("w-2"));
      await documents().update({ is_dream: false, dream_page_id: null }).eq("id", id);
      const before = await row(id);
      expect(await save(page("w-2", "New text.\n"))).not.toBe(id);
      expect(await row(id)).toEqual(before);
    });

    it("does not bring back a file a person deleted", async () => {
      const id = await save(page("w-3"));
      await call(H.deleteDocEndpoint, "DELETE", person(), id);
      expect(await S.saveDreamPage(vault, page("w-3", "Again.\n"))).toEqual({ outcome: "trashed" });
      expect((await row(id)).content).toBe("Fact one.\n");
      expect(await S.deleteDreamPage(vault, "w-3")).toBe(false);
      expect(await S.deleteDreamPage(vault, "never-made")).toBe(false);
    });

    it("keeps each vault's pages apart, and refuses a vault that is not there", async () => {
      const here = await save(page("w-4"));
      const there = await S.saveDreamPage(otherVault, page("w-4", "Other vault.\n"));
      expect(there).toMatchObject({ outcome: "created" });
      expect((await row(here)).content).toBe("Fact one.\n");
      await expect(S.saveDreamPage("00000000-0000-0000-0000-000000000000", page("w-5"))).rejects.toThrow("Vault not found");
    });
  });

  describe("changing a person's document", () => {
    const TEXT = "---\nstatus: active\n---\n\n# Pricing\n\nThe discount is 20%.\n\nSeats are free.";
    const change = { quote: "The discount is 20%.", insert: "The discount is 15%." };
    interface Answer {
      doc: { content: string };
      revisions: { id: string; was: string | null; now: string | null; by: { name: string; agent: boolean }[] }[];
      revisions_base: string;
    }
    const read = async (id: string) => (await (await call(H.readDocEndpoint, "GET", person(), id)).json()) as Answer;
    const policy = (content = TEXT) => create(person(), { title: "Pricing", content, path: "Knowledge/Pricing.md" });

    it("changes the passage at once, as the dream's revision, and a person can reject it", async () => {
      const id = await policy();
      expect(await S.editAsDream(vault, id, change)).toBe("edited");
      const now = await read(id);
      expect(now.doc.content).toBe(TEXT.replace("20%", "15%"));
      expect(now.revisions).toMatchObject([{ was: "The discount is 20%.", now: "The discount is 15%.", by: [{ name: "Dream", agent: true }] }]);
      await call(H.rejectRevisionsEndpoint, "POST", person(), id, { all: true, base: now.revisions_base });
      const back = await read(id);
      expect([back.doc.content, back.revisions]).toEqual([TEXT, []]);
    });

    it("keeps the change when a person accepts it", async () => {
      const id = await policy();
      await S.editAsDream(vault, id, change);
      await call(H.acceptRevisionsEndpoint, "POST", person(), id, { all: true, base: (await read(id)).revisions_base });
      const kept = await read(id);
      expect([kept.doc.content, kept.revisions]).toEqual([TEXT.replace("20%", "15%"), []]);
    });

    it("is a revision even on a document nothing has recorded a version of", async () => {
      const { data, error } = await documents().insert({ title: "Old", content: TEXT, owner_id: owner, vault_id: vault, path: "Knowledge/Old.md" }).select("id").single();
      if (error) throw error;
      expect(await S.editAsDream(vault, data.id, change)).toBe("edited");
      expect((await read(data.id)).revisions).toHaveLength(1);
    });

    it("makes no change that nobody could reject, or that empties the document", async () => {
      const id = await policy();
      expect(await S.editAsDream(vault, id, { quote: "status: active", insert: "status: archived" })).toBe("not_tracked");
      expect(await S.editAsDream(vault, id, { quote: "The discount is 99%.", insert: "x" })).toBe("moved_on");
      const short = await policy("Only line.");
      expect(await S.editAsDream(vault, short, { quote: "Only line.", insert: "" })).toBe("empties");
      expect((await read(short)).doc.content).toBe("Only line.");
      await call(H.trackingEndpoint, "PUT", person(), id, { on: false });
      expect(await S.editAsDream(vault, id, change)).toBe("not_tracked");
      const same = await read(id);
      expect([same.doc.content, same.revisions]).toEqual([TEXT, []]);
    });

    it("finds only people's documents in the Knowledge of the vault it was given", async () => {
      const elsewhere = await create(person(), { title: "Elsewhere", content: TEXT, vault_id: otherVault, path: "Knowledge/Elsewhere.md" });
      const personal = await create(person(), { title: "Personal", content: TEXT, path: "Private/Personal.md" });
      // A second tab has no path. It is where its document is.
      const tab = (await S.createTab(personal)).id;
      await documents().update({ content: TEXT }).eq("id", tab);
      const saved = await S.saveDreamPage(vault, { id: "e-1", title: "Own", content: TEXT, path: "Knowledge/Own.md" });
      if (saved.outcome === "trashed") throw new Error("The file is in the trash.");
      const trashed = await policy();
      await call(H.deleteDocEndpoint, "DELETE", person(), trashed);
      for (const id of [elsewhere, personal, tab, saved.docId, trashed]) expect(await S.editAsDream(vault, id, change)).toBe("not_found");

      // With its first tab in the trash, the rest of a private document is private still.
      const read = async () => (await (await import("../src/server/dream-files")).documentsToDream(vault)).map((d) => d.id);
      expect(await read()).not.toContain(tab);
      await S.deleteDocument(personal);
      expect(await read()).not.toContain(tab);
      expect(await S.editAsDream(vault, tab, change)).toBe("not_found");
    });

    it("a vault has something to read once a document is in its Knowledge", async () => {
      const { hasFilesToDream } = await import("../src/server/dream-files");
      const fresh = (await S.createVault({ owner_id: owner, name: `Fresh ${run}` })).id;
      expect(await hasFilesToDream(fresh)).toBe(false);
      const { doc } = (await (await call(H.createDocEndpoint, "POST", person(), undefined, { title: "Diary", content: "Mine.", path: "Private/Diary.md", vault_id: fresh })).json()) as { doc: { id: string } };
      expect(await hasFilesToDream(fresh)).toBe(false);
      await S.setDocumentPath(doc.id, "Diary.md");
      expect(await hasFilesToDream(fresh)).toBe(true);
      // What an account arrives with is not something of its own.
      const { ensureFirstVault } = await import("../src/server/first-vault");
      const made = await admin.auth.admin.createUser({ email: `arrives-${run}@example.com`, email_confirm: true });
      const newcomer = made.data.user!.id;
      try {
        const first = (await ensureFirstVault(newcomer)).vault.id;
        expect(await hasFilesToDream(first)).toBe(false);
        await S.createDocument({ owner_id: newcomer, by: { kind: "user", userId: newcomer, name: "Newcomer" }, vault_id: first, title: "Plan", content: "Mine.", path: "Plan.md" });
        expect(await hasFilesToDream(first)).toBe(true);
      } finally {
        await documents().delete().eq("owner_id", newcomer);
        await admin.schema("docs").from("vaults").delete().eq("owner_id", newcomer);
        await admin.auth.admin.deleteUser(newcomer);
      }
    });
  });
});
