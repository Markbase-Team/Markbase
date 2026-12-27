import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { configureSupabase } from "@markbase/server/supabase";
import { acceptedMarkdown, getMarkdown, listVersions, rejectRevisions, revisionsOf, setMarkdown, setTracking } from "@markbase/shared/docs";
import type { Actor } from "../src/server/auth";
import { newRunNotes } from "../src/server/dream-runs";
import type { MarkdreamFinding, MarkdreamTarget } from "../src/server/markdream";

// What becomes of the places a dream found two documents disagree, against a
// real Supabase. The disagreements are made up here, as Markdream would report
// them. Runs only when SUPABASE_URL and SUPABASE_KEY are set; skips in plain CI.

const { SUPABASE_URL: URL, SUPABASE_KEY: KEY } = process.env;

describe.skipIf(!URL || !KEY)("disagreements between documents (live)", () => {
  const run = Date.now().toString(36);
  let admin: SupabaseClient;
  let S: typeof import("../src/server");
  let C: typeof import("../src/server/conflicts");
  let me: Extract<Actor, { userId: string }>;
  let owner: string;
  let n = 0;

  beforeAll(async () => {
    configureSupabase(URL!, KEY!);
    admin = createClient(URL!, KEY!, { auth: { persistSession: false } });
    S = await import("../src/server");
    C = await import("../src/server/conflicts");
    const account = await admin.auth.admin.createUser({ email: `conflicts-${run}@example.com`, password: `pw-${run}-Aa1!`, email_confirm: true });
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

  async function setup() {
    const vault = await S.createVault({ name: `Conflicts ${run}`, owner_id: owner });
    const made = await admin.schema("docs").from("dreams").insert({ vault_id: vault.id, project_id: crypto.randomUUID() });
    if (made.error) throw made.error;
    const write = async (title: string, content: string, folder = "Knowledge") => (await S.createDocument({ title, content, owner_id: owner, by: me, vault_id: vault.id, path: `${folder}/${title}.md` })).id;
    const text = (id: string) => S.readDocCrdt(id, "", getMarkdown);
    const edit = (id: string, next: string) => S.editDocCrdt(id, "", { actor: me }, (doc) => setMarkdown(doc, next));
    const apply = (findings: MarkdreamFinding[], unchecked: string[] = []) => C.applyFindings(vault.id, { findings, unchecked }, newRunNotes());
    const states = async () => {
      const { data, error } = await admin.schema("docs").from("dream_findings").select("finding_id, state").eq("vault_id", vault.id);
      if (error) throw error;
      return Object.fromEntries(data.map((r) => [r.finding_id, r.state]));
    };
    return { vault, write, text, edit, apply, states };
  }
  type Said = [docId: string, quote: string, correction?: string];
  /** For "outdated", the first is the outdated one. */
  const between = (kind: "conflict" | "outdated", a: Said, b: Said, id = `f${n++}`): MarkdreamFinding => {
    const [first, second] = [a, b].map(([docId, exact, newText], i): MarkdreamTarget => ({ in: "document", id: docId, title: `T${i}`, anchor: { exact, prefix: "", suffix: "", line: 1 }, ...(newText === undefined ? {} : { newText }) }));
    return { id, kind, action: "change", reason: "They differ.", ...(kind === "conflict" ? { targets: [first, second], evidence: [] } : { targets: [first], evidence: [second] }) };
  };

  it("corrects an outdated passage at once, as a change a person can reject, and never makes it again", async () => {
    const { write, text, apply, states } = await setup();
    const [old, now, more] = [await write("Old", "The trial is **30** days.\n\nMore."), await write("New", "The trial is 14 days."), await write("More", "Trial: 14 days.")];
    const found = between("outdated", [old, "The trial is **30** days.", "The trial is **14** days."], [now, "The trial is 14 days."]);
    expect(await apply([found])).toBe(true);
    expect(await text(old)).toContain("The trial is **14** days.");
    expect(await text(now)).toBe("The trial is 14 days.");
    const history = await S.readDocCrdt(old, "", (doc) => ({ last: listVersions(doc).at(-1), pending: revisionsOf(doc, null).revisions.length }));
    expect(history).toMatchObject({ last: { label: "Updated from T1", agents: ["Dream"] }, pending: 1 });
    expect(await C.conflictsOf(old)).toEqual([]);

    await S.editDocCrdt(old, "", { actor: me }, (doc) => rejectRevisions(doc, "all", null));
    // The next run reports it again, and the same passage against another document too.
    await C.retrySkippedConflicts((await S.getDocument(old))!.vault_id!);
    const again = between("outdated", [old, "The trial is **30** days.", "The trial is **14** days."], [more, "Trial: 14 days."]);
    await apply([found, again]);
    expect(await text(old)).toContain("**30**");
    expect(await states()).toEqual({ [found.id]: "changed", [again.id]: "changed" });
  }, 60_000);

  it("asks a person, and writes nothing, when rejecting its correction brought back older words", async () => {
    const { write, text, edit, apply } = await setup();
    const [plan, now] = [await write("Plan", "Trial: 30 days."), await write("New", "Trial is 14 days.")];
    await edit(plan, "Trial: 20 days.");
    await apply([between("outdated", [plan, "Trial: 20 days.", "Trial: 14 days."], [now, "Trial is 14 days."])]);
    expect(await text(plan)).toBe("Trial: 14 days.");
    await S.editDocCrdt(plan, "", { actor: me }, (doc) => rejectRevisions(doc, "all", null));
    await apply([between("outdated", [plan, "Trial: 30 days.", "Trial: 14 days."], [now, "Trial is 14 days."])]);
    expect(await text(plan)).toBe("Trial: 30 days.");
    expect(await C.conflictsOf(plan)).toMatchObject([{ newer: "other" }]);
  }, 60_000);

  it("corrects a second passage the same words overtook, while the first correction stands", async () => {
    const { write, text, apply } = await setup();
    const [plan, now] = [await write("Plan", "Trial: 30 days.\n\nPay after 30 days."), await write("New", "Trial is 14 days.")];
    await apply([
      between("outdated", [plan, "Trial: 30 days.", "Trial: 14 days."], [now, "Trial is 14 days."]),
      between("outdated", [plan, "Pay after 30 days.", "Pay after 14 days."], [now, "Trial is 14 days."]),
    ]);
    expect(await text(plan)).toBe("Trial: 14 days.\n\nPay after 14 days.");
  }, 60_000);

  it("acts again on an open one once the change it rests on is accepted, and leaves a settled one", async () => {
    const { write, text, apply, states } = await setup();
    const [plan, now] = [await write("Plan", "Trial: 30 days."), await write("New", "Trial is 14 days.")];
    const waiting = { ...between("conflict", [plan, "Trial: 30 days.", "Trial: 14 days."], [now, "Trial is 14 days."], "same"), reason: "They differ. What New says is not accepted yet." };
    const accepted = between("outdated", [plan, "Trial: 30 days.", "Trial: 14 days."], [now, "Trial is 14 days."], "same");
    await apply([waiting]);
    expect(await text(plan)).toBe("Trial: 30 days.");
    await apply([{ ...waiting, reason: "They differ." }]);
    expect(await C.conflictsOf(plan)).toMatchObject([{ reason: "They differ." }]);
    await apply([accepted]);
    expect(await text(plan)).toBe("Trial: 14 days.");
    expect(await states()).toEqual({ same: "changed" });

    const [a, b] = [await write("A", "Seats: 5."), await write("B", "Seats: 9.")];
    const seats = between("conflict", [a, "Seats: 5.", "Seats: 9."], [b, "Seats: 9."], "seats");
    await apply([seats]);
    await S.settleConflict((await C.conflictsOf(a))[0], "both", me);
    await apply([between("outdated", [a, "Seats: 5.", "Seats: 9."], [b, "Seats: 9."], "seats")]);
    expect(await text(a)).toBe("Seats: 5.");
    expect((await states()).seats).toBe("settled");
  }, 60_000);

  it("leaves the text to a person when nobody could reject the change, or there are no words to put in", async () => {
    const { write, text, apply } = await setup();
    const [off, vague, live, now] = [await write("Off", "Price: 5."), await write("Vague", "Price: 6."), await write("Live", "Price: 8."), await write("New", "Price: 7.")];
    await S.editDocCrdt(off, "", { actor: me }, (doc) => setTracking(doc, false));
    await admin.schema("docs").from("documents").update({ public_slug: `live-${run}`, published_at: new Date().toISOString() }).eq("id", live);
    await apply([
      between("outdated", [off, "Price: 5.", "Price: 7."], [now, "Price: 7."]),
      between("outdated", [vague, "Price: 6."], [now, "Price: 7."]),
      between("outdated", [live, "Price: 8.", "Price: 7."], [now, "Price: 7."]),
    ]);
    for (const id of [off, vague, live]) expect(await C.conflictsOf(id)).toMatchObject([{ newer: "other", other: { docId: now } }]);
    expect([await text(off), await text(vague), await text(live)]).toEqual(["Price: 5.", "Price: 6.", "Price: 8."]);
    expect(await C.conflictsOf(now)).toHaveLength(3);
    expect((await C.conflictsOf(now))[0].newer).toBe("this");
  }, 60_000);

  it("tries again on the next run when the text had moved on", async () => {
    const { vault, write, edit, apply, states } = await setup();
    const [old, now] = [await write("Old", "Seats: 5."), await write("New", "Seats: 9.")];
    await edit(old, "Seats: six.");
    const found = between("outdated", [old, "Seats: 5.", "Seats: 9."], [now, "Seats: 9."]);
    await apply([found]);
    expect(await states()).toEqual({ [found.id]: "skipped" });
    await C.retrySkippedConflicts(vault.id);
    expect(await states()).toEqual({});
  }, 60_000);

  it("marks a conflict in both documents until a person keeps a side, and does not ask again", async () => {
    const { write, text, apply, states } = await setup();
    const [a, b] = [await write("A", "Discount: 20%."), await write("B", "Discount: 15%.")];
    const found = between("conflict", [a, "Discount: 20%.", "Discount: 15%."], [b, "Discount: 15%.", "Discount: 20%."]);
    await apply([found]);
    expect([await text(a), await text(b)]).toEqual(["Discount: 20%.", "Discount: 15%."]);
    expect(await C.conflictsOf(a)).toMatchObject([{ id: found.id, newer: null, mine: { quote: "Discount: 20%." }, other: { docId: b, quote: "Discount: 15%." } }]);
    const [fromB] = await C.conflictsOf(b);
    expect(fromB).toMatchObject({ mine: { quote: "Discount: 15%." }, other: { docId: a } });

    expect(await S.settleConflict(fromB, "this", me)).toBe(true);
    expect([await text(a), await text(b)]).toEqual(["Discount: 15%.", "Discount: 15%."]);
    // Their choice is accepted as they make it: the next dream reads accepted text.
    expect(await S.readDocCrdt(a, "", (doc) => [revisionsOf(doc, null).revisions, acceptedMarkdown(doc, null)])).toEqual([[], "Discount: 15%."]);
    expect(await S.readDocCrdt(a, "", (doc) => listVersions(doc).at(-1)?.author)).toBe("Person");
    await apply([found]);
    expect(await states()).toEqual({ [found.id]: "settled" });
    // Its words are gone, so there is nothing left to choose.
    expect(await S.settleConflict(fromB, "this", me)).toBe(false);
    expect(await S.openConflict(a, found.id)).toBeNull();
  }, 60_000);

  it("keeps both when a person says both are right, and changes nothing without words to put in", async () => {
    const { write, text, apply } = await setup();
    const [a, b] = [await write("A", "Open at 9."), await write("B", "Open at 10.")];
    await apply([between("conflict", [a, "Open at 9."], [b, "Open at 10."])]);
    const [conflict] = await C.conflictsOf(a);
    expect(await S.settleConflict(conflict, "other", me)).toBe(false);
    expect(await S.settleConflict(conflict, "both", me)).toBe(true);
    expect([await text(a), await text(b)]).toEqual(["Open at 9.", "Open at 10."]);
    expect(await C.conflictsOf(a)).toEqual([]);
  }, 60_000);

  it("shows none that quote a document outside Knowledge, or words that are gone", async () => {
    const { vault, write, edit, apply, states } = await setup();
    const [a, b, c, out] = [await write("A", "X: 1."), await write("B", "X: 2."), await write("C", "X: 3."), await write("Out", "X: 4.", "Private")];
    const [ab, ac] = [between("conflict", [a, "X: 1."], [b, "X: 2."]), between("conflict", [a, "X: 1."], [c, "X: 3."])];
    await apply([ab, ac, between("conflict", [a, "X: 1."], [out, "X: 4."])]);
    expect(Object.keys(await states())).toHaveLength(2);
    await edit(c, "X: 1.");
    expect((await C.conflictsOf(a)).map((x) => x.id)).toEqual([ab.id]);
    await S.setDocumentPath(b, "Private/B.md");
    expect(await C.conflictsOf(a)).toEqual([]);
    await C.dropConflictsFor(vault.id, [b]);
    expect(await states()).toEqual({ [ac.id]: "open" });
    // Fixed, says the next run. It says nothing about a document it could not check.
    await apply([], [c]);
    expect(await states()).toEqual({ [ac.id]: "open" });
    await apply([]);
    expect(await states()).toEqual({});
  }, 60_000);

  it("treats a second tab as being where its document is, so a private one is never quoted", async () => {
    const { write, apply, states } = await setup();
    const [a, open, secret] = [await write("A", "X: 1."), await write("Open", "Hello"), await write("Secret", "Hello", "Private")];
    // A tab has no path of its own.
    const tabOf = async (id: string) => {
      const tab = (await S.createTab(id)).id;
      await S.editDocCrdt(tab, "", { actor: me }, (doc) => setMarkdown(doc, "X: 2."));
      return tab;
    };
    const [shown, hidden] = [await tabOf(open), await tabOf(secret)];
    const seen = between("conflict", [a, "X: 1."], [shown, "X: 2."]);
    await apply([seen, between("conflict", [a, "X: 1."], [hidden, "X: 2."])]);
    expect(await states()).toEqual({ [seen.id]: "open" });
    await S.setDocumentPath(open, "Private/Open.md");
    expect(await C.conflictsOf(a)).toEqual([]);
  }, 60_000);

  it("keeps every passage with what is around it, and waits for one that starts later", async () => {
    const { vault, write, apply, states } = await setup();
    const [a, b] = [await write("A", "X: 1."), await write("B", "X: 2.")];
    const found = between("conflict", [a, "X: 1."], [b, "X: 2."]);
    await apply([found, { ...between("outdated", [a, "X: 1.", "X: 2."], [b, "X: 2."]), from: "2999-01-01" }]);
    expect(await states()).toEqual({ [found.id]: "open" });
    const { data } = await admin.schema("docs").from("dream_findings").select("targets, evidence").eq("vault_id", vault.id).single();
    expect(data).toEqual({ targets: found.targets, evidence: [] });
  }, 60_000);

  it("works through many, some at a time", async () => {
    const { write, apply, states } = await setup();
    const [a, b] = [await write("A", "X: 1."), await write("B", "X: 2.")];
    const found = Array.from({ length: 21 }, () => between("conflict", [a, "X: 1."], [b, "X: 2."]));
    expect(await apply(found)).toBe(false);
    expect(await apply(found)).toBe(true);
    expect(Object.keys(await states())).toHaveLength(21);
  }, 60_000);
});
