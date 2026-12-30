import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { configureSupabase } from "@markbase/server/supabase";
import { acceptRevisions, getMarkdown, rejectRevisions, setMarkdown, INDEX_PATH } from "@markbase/shared/docs";
import type { Actor } from "../src/server/auth";
import { newRunNotes } from "../src/server/dream-runs";
import type { MarkdreamFinding, MarkdreamTarget } from "../src/server/markdream";

// A vault's index, and a document marked as out of date as a whole, against a
// real Supabase. Runs only when SUPABASE_URL and SUPABASE_KEY are set.

const { SUPABASE_URL: URL, SUPABASE_KEY: KEY } = process.env;

describe.skipIf(!URL || !KEY)("what a dream leaves a person with (live)", () => {
  const run = Date.now().toString(36);
  let admin: SupabaseClient;
  let S: typeof import("../src/server");
  let C: typeof import("../src/server/conflicts");
  let D: typeof import("../src/server/dream-index");
  let F: typeof import("../src/server/dream-files");
  let me: Extract<Actor, { userId: string }>;
  let owner: string;

  beforeAll(async () => {
    configureSupabase(URL!, KEY!);
    admin = createClient(URL!, KEY!, { auth: { persistSession: false } });
    [S, C, D, F] = await Promise.all([import("../src/server"), import("../src/server/conflicts"), import("../src/server/dream-index"), import("../src/server/dream-files")]);
    const account = await admin.auth.admin.createUser({ email: `start-${run}@example.com`, password: `pw-${run}-Aa1!`, email_confirm: true });
    if (account.error) throw account.error;
    owner = account.data.user.id;
    me = { kind: "user", userId: owner, name: "Person" };
  }, 30_000);

  afterAll(async () => {
    if (!owner) return;
    await admin.schema("docs").from("documents").delete().eq("owner_id", owner);
    await admin.schema("docs").from("vaults").delete().eq("owner_id", owner);
    await admin.auth.admin.deleteUser(owner);
  });

  const said = (id: string, exact: string | null, newText?: string): MarkdreamTarget => ({ in: "document", id, title: "T", anchor: exact === null ? null : { exact, prefix: "", suffix: "", line: 1 }, ...(newText === undefined ? {} : { newText }) });
  const finding = (id: string, kind: "conflict" | "outdated", reason: string, targets: MarkdreamTarget[], evidence: MarkdreamTarget[] = []): MarkdreamFinding => ({ id, kind, action: "change", reason, targets, evidence });

  async function setup() {
    const vault = await S.createVault({ name: `Start ${run}`, owner_id: owner });
    const write = async (title: string, content: string) => (await S.createDocument({ title, content, owner_id: owner, by: me, vault_id: vault.id, path: `Knowledge/${title}.md` })).id;
    const apply = (findings: MarkdreamFinding[], settled: string[] = [], done: string[] = []) => C.applyFindings(vault.id, { findings, settled, done }, newRunNotes());
    const page = async () => {
      const file = await F.dreamFile(vault.id, D.indexPageId(vault.id));
      return file && { ...file, text: await S.readDocCrdt(file.id, file.content, getMarkdown) };
    };
    return { vault, write, apply, page };
  }

  it("lists each thing once, whatever it is in, and drops it once a person has seen to it", async () => {
    const { vault, write, apply, page } = await setup();
    const [plan, hosting, api, mail, a, b] = [await write("Plan", "Host on X."), await write("Hosting", "We host on Y."), await write("API", "The key is free."), await write("Mail", "The key costs 5."), await write("A [old]", "Price: 9."), await write("B", "Price: 9.")];
    const now = said(hosting, "We host on Y.");
    await apply([
      finding("ask", "conflict", "Nobody said whether the key is free.", [said(api, "The key is free."), said(mail, "The key costs 5.")]),
      finding("whole", "outdated", "Hosting moved to Y.", [said(plan, null)], [now]),
      finding("p1", "outdated", "The price is 12.", [said(a, "Price: 9.", "Price: 12.")], [now]),
      finding("p2", "outdated", "The price is 12.", [said(b, "Price: 9.", "Price: 12.")], [now]),
      finding("own", "outdated", "Mail is old.", [said(mail, "The key costs 5.")], [now]),
    ]);
    // Without a run that says where to look, there is no page yet.
    await D.writeIndex(vault.id);
    expect(await page()).toBeNull();
    await D.writeIndex(vault.id, ["- Prices: [[prices]]"]);
    const text = (await page())!.text;
    expect(text.startsWith(`## Only you can say\n\n- Nobody said whether the key is free. See [API](${api}), [Mail](${mail}).\n\n## Files that are out of date\n\n- [Plan](${plan}), replaced by [Hosting](${hosting}). Hosting moved to Y.\n\n`)).toBe(true);
    const corrected = text.split("## Corrected, for you to accept or reject\n\n")[1].split("\n\n")[0];
    expect(corrected.split("\n")).toHaveLength(1);
    for (const link of [`[A old](${a})`, `[B](${b})`]) expect(corrected).toContain(link);
    // What agents asked for in vain stands above where to look, until a run says otherwise.
    await D.writeIndex(vault.id, ["- Prices: [[prices]]"], ["How long backups are kept"]);
    await D.writeIndex(vault.id);
    expect((await page())!.text.endsWith("## Asked for, and in no document\n\n- How long backups are kept\n\n## Where to look\n\n- Prices: [[prices]]")).toBe(true);
    await D.writeIndex(vault.id, undefined, []);
    expect((await page())!.text).toBe(text);
    expect(text).toContain(`## Out of date, for you to correct\n\n- Mail is old. In [Mail](${mail}).`);
    expect(text.endsWith("## Where to look\n\n- Prices: [[prices]]")).toBe(true);
    expect((await F.livePages(vault.id))[0].docId).toBe((await page())!.id);
    expect((await page())!.path).toBe(INDEX_PATH);

    // One accepted, one rejected, one settled, one said to hold. Its own lines stay.
    await S.editDocCrdt(a, "", { actor: me }, (doc) => acceptRevisions(doc, "all", null));
    await S.editDocCrdt(b, "", { actor: me }, (doc) => rejectRevisions(doc, "all", null));
    for (const [doc, id] of [[api, "ask"], [plan, "whole"], [mail, "own"]]) expect(await C.settleConflict((await C.openConflict(doc, id))!, "both", me)).toBe(true);
    await D.writeIndex(vault.id);
    expect((await page())!.text).toBe("## Where to look\n\n- Prices: [[prices]]");
    expect(await C.saidToHold(plan)).toBe(true);
    await D.writeIndex(vault.id, []);
    expect((await page())!.text).toBe("Nothing needs you now.");
  }, 60_000);

  it("says where it leads to a document that is out of date, for as long as it is", async () => {
    const { vault, write, apply, page } = await setup();
    const [plan, mail, now] = [await write("Plan", "Host on X."), await write("Mail", "The key costs 5. Seats: 5."), await write("Now", "We host on Y. Desks: 5.")];
    await apply([
      finding("whole", "outdated", "Hosting moved.", [said(plan, null)], [said(now, "We host on Y.")]),
      finding("part", "outdated", "Mail is old.", [said(mail, "The key costs 5.")], [said(now, "We host on Y.")]),
      // The correction is in the text already.
      finding("put right", "outdated", "Seats went up.", [said(now, "Desks: 5.", "Desks: 6.")], [said(mail, "Seats: 5.")]),
    ]);
    const line = `- Hosting: [Now](${now}), [Plan](${plan}), and by mail [Mail](${mail}), [[prices]]`;
    const marked = `- Hosting: [Now](${now}), [Plan](${plan}) (out of date), and by mail [Mail](${mail}) (partly out of date), [[prices]]`;
    await D.writeIndex(vault.id, [line]);
    expect((await page())!.text.endsWith(marked)).toBe(true);
    await D.writeIndex(vault.id);
    expect((await page())!.text.endsWith(marked)).toBe(true);
    for (const [doc, id] of [[plan, "whole"], [mail, "part"]]) expect(await C.settleConflict((await C.openConflict(doc, id))!, "both", me)).toBe(true);
    await D.writeIndex(vault.id);
    expect((await page())!.text.endsWith(line)).toBe(true);
  }, 60_000);

  it("says many things in one file as one, and leaves those of several files alone", async () => {
    const { vault, write, apply, page } = await setup();
    const [plan, note, now] = [await write("Plan", "One. Two. Three. Four."), await write("Note", "Four."), await write("Now", "New.")];
    const of = (id: string, doc: string, words: string, reason: string) => finding(id, "outdated", reason, [said(doc, words)], [said(now, "New.")]);
    await apply([of("1", plan, "One.", "One went."), of("2", plan, "Two.", "Two went."), of("4", plan, "Four.", "Four went."), of("5", note, "Four.", "Four went.")]);
    await D.writeIndex(vault.id, []);
    // Two of its own are two entries.
    expect((await page())!.text.split("\n").filter((l) => l.startsWith("- "))).toHaveLength(3);
    await apply([of("3", plan, "Three.", "Three went.")]);
    await D.writeIndex(vault.id);
    const entries = (await page())!.text.split("\n").filter((l) => l.startsWith("- "));
    expect(entries).toHaveLength(2);
    expect(entries.find((l) => l.startsWith(`- 3 things in [Plan](${plan}). The first: `))).toBeDefined();
    expect(entries.find((l) => l.startsWith("- Four went. In "))).toContain(`[Note](${note})`);
  }, 60_000);

  it("says how many more there are, is not made for nothing, and stays away once deleted", async () => {
    const { vault, write, apply, page } = await setup();
    await D.writeIndex(vault.id, []);
    expect(await page()).toBeNull();
    const now = await write("Now", "New.");
    const old = await Promise.all(Array.from({ length: 14 }, (_, i) => write(`Old ${i}`, "Old.")));
    await apply(old.map((id, i) => finding(`w${i}`, "outdated", `Reason ${i}.`, [said(id, null)], [said(now, "New.")])));
    await D.writeIndex(vault.id, []);
    const { text, id } = (await page())!;
    expect(text.split("\n").filter((l) => l.startsWith("- "))).toHaveLength(13);
    expect(text).toContain("- And 2 more.");
    // The next dream is not sent its own list to read.
    const { data } = await admin.schema("docs").from("dream_changes").select("doc_id").eq("doc_id", id);
    expect(data).toEqual([]);
    await S.deleteDocumentGroup(id);
    await D.writeIndex(vault.id, ["- x"]);
    expect((await page())!.deleted_at).not.toBeNull();
  }, 60_000);

  it("keeps a whole document marked until someone says otherwise, and reports nothing of its passages", async () => {
    const { vault, write, apply } = await setup();
    const [plan, hosting] = [await write("Plan", "Host on X."), await write("Hosting", "We host on Y.")];
    const passage = finding("p", "conflict", "X or Y.", [said(plan, "Host on X."), said(hosting, "We host on Y.")]);
    const whole = finding("w", "outdated", "Hosting moved.", [said(plan, null)], [said(hosting, "We host on Y.")]);
    await apply([passage]);
    expect(await C.conflictsOf(plan)).toMatchObject([{ id: "p" }]);
    expect(await C.replacementOf(plan)).toBeNull();
    await apply([whole]);
    await apply([passage]);
    expect((await C.conflictsOf(plan)).map((c) => c.id)).toEqual(["w"]);
    await S.editDocCrdt(plan, "", { actor: me }, (doc) => setMarkdown(doc, "Host on Z."));
    await apply([], [], [plan]);
    // The fixed steps say nothing of whole documents.
    await C.applyFindings(vault.id, { findings: [], unchecked: [] }, newRunNotes());
    expect(await C.replacementOf(plan)).toMatchObject({ id: "w", newer: "other", other: { docId: hosting } });
    expect(await C.replacementOf(hosting)).toBeNull();
    // Not when the one that replaced it is private now.
    await S.setDocumentPath(hosting, "Private/Hosting.md");
    expect(await C.replacementOf(plan)).toBeNull();
    await S.setDocumentPath(hosting, "Knowledge/Hosting.md");
    await apply([], ["w"]);
    expect(await C.replacementOf(plan)).toBeNull();
    // A person's word stands over the dream's.
    await apply([whole]);
    await C.settleConflict((await C.replacementOf(plan))!, "both", me);
    await apply([whole]);
    expect(await C.replacementOf(plan)).toBeNull();
  }, 60_000);
});
