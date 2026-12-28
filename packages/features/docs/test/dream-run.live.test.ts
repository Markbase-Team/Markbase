import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { configureSupabase } from "@markbase/server/supabase";
import { acceptedMarkdown, getMarkdown, revisionsOf } from "@markbase/shared/docs";
import { serveSource } from "./source-server";
import { limitRuns, unlimitedDreams } from "./unlimited-dreams";
import type { Actor } from "../src/server/auth";
import type { VaultRow } from "../src/server/vaults";

// A vault's whole dream, against a real Supabase and a real Markdream on this
// machine: documents go out, pages come back as dream files, and what people
// did to either in between holds. Markdream runs with a model that writes by
// rules: a line "- page/key: value" goes on that page as "key is value".
// Runs only when SUPABASE_URL, SUPABASE_KEY, MARKDREAM_URL and MARKDREAM_API_KEY
// are set; skips in plain CI.

const { SUPABASE_URL: URL, SUPABASE_KEY: KEY, MARKDREAM_URL } = process.env;

describe.skipIf(!URL || !KEY || !MARKDREAM_URL)("a vault's dream (live)", () => {
  const run = Date.now().toString(36);
  let admin: SupabaseClient;
  let S: typeof import("../src/server");
  let agentAgain: () => Promise<void>;
  let me: Actor;
  let owner: string;
  let source: string;
  let close: () => void;
  let limitAgain: () => Promise<void>;

  const documents = () => admin.schema("docs").from("documents");

  beforeAll(async () => {
    configureSupabase(URL!, KEY!);
    admin = createClient(URL!, KEY!, { auth: { persistSession: false } });
    S = await import("../src/server");
    ({ url: source, close } = await serveSource());
    const account = await admin.auth.admin.createUser({ email: `run-${run}@example.com`, password: `pw-${run}-Aa1!`, email_confirm: true });
    if (account.error) throw account.error;
    owner = account.data.user.id;
    me = { kind: "user", userId: owner, name: "Person" };
    // One account, many vaults: past its credit.
    limitAgain = await unlimitedDreams(admin, owner);
    agentAgain = await limitRuns(admin, null);
  }, 30_000);

  afterAll(async () => {
    await agentAgain?.();
    close?.();
    await limitAgain?.();
    if (!owner) return;
    await documents().delete().eq("owner_id", owner);
    await admin.schema("docs").from("vaults").delete().eq("owner_id", owner);
    await admin.auth.admin.deleteUser(owner);
  });

  /** A new vault, and what a person and the dream do in it. */
  async function setup() {
    const vault: VaultRow = await S.createVault({ name: `Dream ${run}`, owner_id: owner });
    /** A document in Knowledge, unless `folder` is Private. */
    const write = async (title: string, content: string, folder = "Knowledge") => (await S.createDocument({ title, content, owner_id: owner, by: me, vault_id: vault.id, path: `${folder}/${title}.md` })).id;
    const text = async (id: string) => S.readDocCrdt(id, "", getMarkdown);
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
    /** The dream's files by path, trashed ones left out. */
    const files = async () => {
      const { data, error } = await documents().select("id, title, path").eq("vault_id", vault.id).eq("is_dream", true).is("deleted_at", null).order("path");
      if (error) throw error;
      return new Map(await Promise.all(data.map(async (d) => [d.path as string, { id: d.id as string, title: d.title as string, text: await text(d.id) }] as const)));
    };
    /** Every human document, row and text, to compare before and after. */
    const humans = async () => {
      const { data, error } = await documents().select("*").eq("vault_id", vault.id).eq("is_dream", false).order("id");
      if (error) throw error;
      return Promise.all(data.map(async (d) => ({ ...d, crdt: await text(d.id), versions: await S.readDocCrdt(d.id, "", (y) => y.getArray("versions").length) })));
    };
    return { vault, write, text, dream, finish, files, humans };
  }
  const setMarkdown = async (id: string, next: string) => {
    const d = await import("@markbase/shared/docs");
    await S.editDocCrdt(id, "", { actor: me }, (doc) => d.setMarkdown(doc, next));
  };

  it("makes dream files that cite their documents, and leaves every human document as it was", async () => {
    const { vault, write, dream, files, humans } = await setup();
    expect(await S.checkDream(vault.id)).toEqual({ state: "never" });
    expect(await S.startDream(vault, source)).toEqual({ refused: "nothing_to_read" });
    const fleet = await write("Fleet", "- gpu-fleet/eval host: H200\n- k3s/api bind: public");
    await write("Empty", "");
    const before = await humans();

    expect(await dream()).toMatchObject({ state: "idle", error: null });
    const made = await files();
    expect([...made.keys()]).toEqual(["dream/gpu-fleet.md", "dream/k3s.md"]);
    expect(made.get("dream/gpu-fleet.md")!.text).toContain(`- eval host is H200. [Fleet](${fleet}): "eval host: H200"`);
    expect(await humans()).toEqual(before);

    // Run again with nothing changed: the same files, untouched.
    await dream();
    expect(await files()).toEqual(made);
  }, 60_000);

  it("says nothing of a document made private while the run went on", async () => {
    const { vault, write, dream, finish, files } = await setup();
    const pay = await write("Pay", "- people/pay: CANARY\n- money/pay: CANARY");
    await write("Keep", "- people/office: Riga");
    expect(await S.startDream(vault, source)).toMatchObject({ already: false });
    await S.setDocumentPath(pay, "Private/Pay.md");
    await finish();
    const made = await files();
    expect([...made.keys()]).toEqual(["dream/people.md"]);
    expect(made.get("dream/people.md")!.text).toContain("office is Riga");
    expect(made.get("dream/people.md")!.text).not.toContain("CANARY");
    // The next run forgets it, and what the others said stays.
    await dream();
    expect((await files()).get("dream/people.md")!.text).toContain("office is Riga");
  }, 60_000);

  it.each(["its first dream", "a later dream"])("makes a page again that was left out of %s", async (first) => {
    const { vault, write, dream, finish, files } = await setup();
    const pay = await write("Pay", "- people/pay: 9000\n- office/rent: 10");
    await write("Keep", "- office/city: Riga");
    // With a page from an earlier run its file goes to the trash; without one it was never made.
    if (first === "a later dream") await dream();
    const hide = async () => {
      expect(await S.startDream(vault, source)).toMatchObject({ already: false });
      await S.setDocumentPath(pay, "Private/Pay.md");
      await finish();
      expect([...(await files()).keys()]).toEqual(["dream/office.md"]);
      expect((await files()).get("dream/office.md")!.text).not.toContain("rent");
    };
    await hide();
    // Back in Knowledge: everything it said is there again.
    await S.setDocumentPath(pay, "Knowledge/Pay.md");
    await dream();
    expect((await files()).get("dream/people.md")!.text).toContain("pay is 9000");
    expect((await files()).get("dream/office.md")!.text).toContain("rent is 10");
    // Left private, and another document needs a page of that name.
    await hide();
    await write("Team", "- people/lead: Sam");
    await dream();
    const people = (await files()).get("dream/people.md")!.text;
    expect(people).toContain("lead is Sam");
    expect(people).not.toContain("9000");
  }, 60_000);

  it("follows a changed document, and says what nobody has accepted yet", async () => {
    const { write, dream, files } = await setup();
    const id = await write("Fleet", "- gpu-fleet/eval host: H200");
    await dream();
    const first = (await files()).get("dream/gpu-fleet.md")!;

    await setMarkdown(id, "- gpu-fleet/eval host: B300");
    await dream();
    const waiting = (await files()).get("dream/gpu-fleet.md")!;
    expect(waiting.id).toBe(first.id);
    expect(waiting.text).toMatch(/Not accepted yet: the line below\.\n+.*eval host is B300/);

    const { acceptRevisions } = await import("@markbase/shared/docs");
    await S.editDocCrdt(id, "", { actor: me }, (doc) => acceptRevisions(doc, "all", null));
    await dream();
    const now = (await files()).get("dream/gpu-fleet.md")!;
    expect(now.id).toBe(first.id);
    expect(now.text).toContain("eval host is B300");
    expect(now.text).not.toContain("Not accepted yet");
  }, 60_000);

  it("corrects what a change nobody has accepted overtook, and says that it is not accepted", async () => {
    const { write, text, dream } = await setup();
    const plan = await write("Plan", "The trial is 30 days.");
    const decisions = await write("Decisions", "Nothing yet.");
    await setMarkdown(decisions, "The trial is 14 days as decided on 12 December.");
    await dream();
    expect(await text(plan)).toBe("The trial is 14 days.");
    expect(await S.readDocCrdt(plan, "", (doc) => acceptedMarkdown(doc, null))).toBe("The trial is 30 days.");
    expect(await S.findingsOf((await S.getDocument(plan))!.vault_id!)).toMatchObject([{ state: "changed", reason: expect.stringContaining("not accepted yet"), evidence: [{ id: decisions }] }]);
  }, 60_000);

  it("keeps a person's edits to a dream file, made before a run or during it", async () => {
    const { vault, write, dream, finish, files } = await setup();
    const doc = await write("Fleet", "- gpu-fleet/eval host: H200");
    await dream();
    const file = (await files()).get("dream/gpu-fleet.md")!;
    await setMarkdown(file.id, `Ask Sam first.\n\n${file.text}`);
    await write("More", "- gpu-fleet/count: 4");
    expect(await S.startDream(vault, source)).toMatchObject({ already: false });
    const during = (await files()).get("dream/gpu-fleet.md")!.text;
    await setMarkdown(file.id, during.replace("Ask Sam first.", "Ask Sam or Kim first."));
    await finish();
    const text = (await files()).get("dream/gpu-fleet.md")!.text;
    expect(text).toContain("Ask Sam or Kim first.");
    expect(text).toContain("eval host is H200");
    expect(text).toContain("count is 4");
    expect(doc).toBeTruthy();
  }, 60_000);

  it("does not bring back a dream file a person deleted, or one they made their own", async () => {
    const { write, dream, files } = await setup();
    await write("Fleet", "- gpu-fleet/eval host: H200\n- k3s/api bind: public\n- release/cadence: weekly");
    await dream();
    const made = await files();
    await S.deleteDocument(made.get("dream/k3s.md")!.id);
    const taken = made.get("dream/release.md")!.id;
    await documents().update({ is_dream: false, dream_page_id: null }).eq("id", taken);

    await write("More", "- k3s/nodes: 3\n- release/day: Monday\n- gpu-fleet/count: 4");
    expect(await dream()).toMatchObject({ error: null });
    expect([...(await files()).keys()]).toEqual(["dream/gpu-fleet.md"]);
    const { data } = await documents().select("content").eq("id", taken).single();
    expect(data!.content).not.toContain("Monday");
  }, 60_000);

  it("reads all but the Private folder, and a dream file stays in the folder they moved it to", async () => {
    const { write, dream, files } = await setup();
    const diary = await write("Diary", "- diary/mood: blue", "Private");
    await write("Near", "- diary/sleep: bad", "private/Knowledge");
    const tab = (await S.createTab(diary)).id;
    await documents().update({ content: "- diary/food: bad" }).eq("id", tab);
    await write("Fleet", "- gpu-fleet/eval host: H200");
    await dream();
    const [[, file]] = [...(await files())];
    await S.setDocumentPath(file.id, "infra/notes/gpu-fleet.md");
    await write("More", "- gpu-fleet/count: 4");
    await dream();
    const made = await files();
    expect([...made.keys()]).toEqual(["infra/notes/gpu-fleet.md"]);
    expect(JSON.stringify([...made.values()])).not.toMatch(/is blue|is bad/);
  }, 60_000);

  it("removes what it quoted from a document a person makes private", async () => {
    const { write, dream, files } = await setup();
    const secret = await write("Private", "- diary/mood: blue\n- gpu-fleet/owner: Sam");
    await write("Fleet", "- gpu-fleet/eval host: H200");
    await dream();
    expect([...(await files()).keys()]).toEqual(["dream/diary.md", "dream/gpu-fleet.md"]);
    await S.setDocumentPath(secret, "Private/Private.md");
    expect(await dream()).toMatchObject({ error: null });
    const made = await files();
    expect([...made.keys()]).toEqual(["dream/gpu-fleet.md"]);
    expect(made.get("dream/gpu-fleet.md")!.text).toContain("eval host is H200");
    expect(made.get("dream/gpu-fleet.md")!.text).not.toMatch(/Sam|Private/);
    // Moved back, it is read again.
    await S.setDocumentPath(secret, "Knowledge/Private.md");
    await dream();
    expect((await files()).get("dream/gpu-fleet.md")!.text).toContain("owner is Sam");
  }, 60_000);

  it("keeps the notes on other pages when a document is made private before the run", async () => {
    const { write, dream, files } = await setup();
    const secret = await write("Secret", "- diary/mood: blue");
    const fleet = await write("Fleet", "- gpu-fleet/eval host: H200");
    await setMarkdown(fleet, "- gpu-fleet/eval host: B300");
    await dream();
    expect((await files()).get("dream/gpu-fleet.md")!.text).toContain("Not accepted yet");
    await S.setDocumentPath(secret, "Private/Secret.md");
    await dream();
    const made = await files();
    expect([...made.keys()]).toEqual(["dream/gpu-fleet.md"]);
    expect(made.get("dream/gpu-fleet.md")!.text).toContain("Not accepted yet");
  }, 60_000);

  it.each(["before the run", "during it"])("leaves no edited note that tells what a document made private %s said", async (when) => {
    const { vault, write, dream, finish, files } = await setup();
    const pay = await write("Pay", "The wage is 9000 euro.\n\n- people/pay: CANARY");
    await write("Other", "The wage is 8000 euro.\n\n- people/office: Riga");
    await dream();
    const page = (await files()).get("dream/people.md")!;
    await setMarkdown(page.id, `Disputed, ask a person: the line below. Ask Sam. One says 9000 euro. [Other](x): "8000 euro"\n\n${page.text}`);
    if (when === "before the run") {
      await S.setDocumentPath(pay, "Private/Pay.md");
      await dream();
    } else {
      expect(await S.startDream(vault, source)).toMatchObject({ already: false });
      await S.setDocumentPath(pay, "Private/Pay.md");
      await finish();
    }
    const text = (await files()).get("dream/people.md")!.text;
    expect(text).toContain("office is Riga");
    expect(text).not.toMatch(/9000|CANARY/);
  }, 60_000);

  describe.each(["before the run", "during it"])("a dream page a person edits while the run goes on, its document made private %s", (when) => {
    it.each<[string, (text: string) => string, string]>([
      ["at the end", (t) => `${t.trimEnd()}\n\nAsk Kim.`, "Ask Kim."],
      ["on the private line", (t) => t.replace("CANARY.", "CANARY, says Kim."), ""],
      ["beside it", (t) => t.replace(/^(.*pay is CANARY.*)$/m, "$1\n- Ask Kim."), "Ask Kim."],
      ["in a note", (t) => t.replace("the line below.", "the line below. Ask Sam."), ""],
    ])("%s", async (_where, change, kept) => {
      const { vault, write, text, dream, finish, files } = await setup();
      const pay = await write("Pay", "- people/pay: CANARY");
      await write("Other", "- people/office: Riga");
      await dream();
      const { id, text: first } = (await files()).get("dream/people.md")!;
      await setMarkdown(id, `Disputed, ask a person: the line below. One says CANARY. [Other](x): "8000"\n\n${first}`);
      if (when === "before the run") await S.setDocumentPath(pay, "Private/Pay.md");
      expect(await S.startDream(vault, source)).toMatchObject({ already: false });
      if (when === "during it") await S.setDocumentPath(pay, "Private/Pay.md");
      const before = await text(id);
      expect(change(before)).not.toBe(before);
      await setMarkdown(id, change(before));
      await finish();
      for (const again of [false, true]) {
        if (again) await dream();
        const now = await text(id);
        expect(now).toContain("office is Riga");
        expect(now).toContain(kept);
        expect(now).not.toContain("CANARY");
      }
    }, 60_000);
  });

  it("takes up a run whose start it never heard back about", async () => {
    const { vault, write, finish, files } = await setup();
    await write("Fleet", "- gpu-fleet/eval host: H200");
    await S.startDream(vault, source);
    await admin.schema("docs").from("dreams").update({ run_id: null }).eq("vault_id", vault.id);
    expect(await S.startDream(vault, source)).toMatchObject({ already: false });
    expect(await finish()).toMatchObject({ error: null });
    expect([...(await files()).keys()]).toEqual(["dream/gpu-fleet.md"]);
    const { data } = await admin.schema("docs").from("dreams").select("run_id, read_key").eq("vault_id", vault.id);
    expect(data).toEqual([{ run_id: null, read_key: null }]);
  }, 60_000);

  it("corrects what another document overtook, once, however many windows ask", async () => {
    const { vault, write, text, finish, files } = await setup();
    const old = await write("Plan", "The trial is 30 days.\n\n- gpu-fleet/count: 4");
    await write("Decisions", "The trial is 14 days as decided on 12 December.");
    const [a, b] = [await write("A", "The discount is 20%."), await write("B", "The discount is 15%.")];
    await S.startDream(vault, source);
    await Promise.all([finish(), finish(), finish()]);
    expect(await text(old)).toContain("The trial is 14 days");
    expect(await S.readDocCrdt(old, "", (doc) => revisionsOf(doc, null).revisions.length)).toBe(1);
    expect(await S.conflictsOf(a)).toMatchObject([{ other: { docId: b } }]);
    expect([...(await files()).keys()]).toEqual(["dream/gpu-fleet.md"]);

    // A call that never finished saving is taken over once it is stale.
    await S.startDream(vault, source);
    const savingAt = (minutesAgo: number) => admin.schema("docs").from("dreams").update({ saving_at: new Date(Date.now() - minutesAgo * 60_000).toISOString() }).eq("vault_id", vault.id);
    await savingAt(1);
    await new Promise((r) => setTimeout(r, 4000));
    expect(await S.checkDream(vault.id)).toMatchObject({ state: "running" });
    await savingAt(11);
    expect(await finish()).toMatchObject({ state: "idle", error: null });
    const { data } = await admin.schema("docs").from("dreams").select("saving_at").eq("vault_id", vault.id).single();
    expect(data).toEqual({ saving_at: null });
  }, 60_000);
});
