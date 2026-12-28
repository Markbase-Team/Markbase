import { logFailure } from "@markbase/shared/failure";
import { supabase } from "@markbase/server/supabase";
import { offsetForQuote, getMarkdown, applyAcceptedEdit, pinnedVersion, type ConflictChoice, type DreamFinding, type DreamPassage } from "@markbase/shared/docs";
import type { Actor } from "./auth";
import { editDocCrdt, readDocCrdt } from "./doc-crdt";
import { getDocument, type DocumentRow } from "./documents";
import { editAsDream, livePages, stillInKnowledge } from "./dream-files";
import type { RunNotes } from "./dream-runs";
import { nudgeDocText } from "./sync-nudges";
import type { MarkdreamAgentResult, MarkdreamFinding, MarkdreamPlace, MarkdreamResult, MarkdreamTarget } from "./markdream";

// What becomes of each place a dream found two documents disagree.
//
// When one document plainly replaces what the other says, the outdated
// passage is corrected at once, as a tracked change a person can reject. When
// nothing says which one stands, neither text is touched: the passage is
// marked in both documents until a person chooses (a conflict that is open).
//
// A whole document that another one replaced is marked as such until a person
// says it still holds, or the dream finds it does. Nothing in it is changed,
// and nothing is said of its passages: the mark sends its reader to the other.
//
// Markdream reports a disagreement on every run until one side is fixed, so what
// was done is kept: a correction a person rejected is not made again, and a
// conflict they settled is not shown again.

const TABLE = "dream_findings";
const db = () => supabase.schema("docs").from(TABLE);

/** Disagreements handled in one call: each may open and save a document, and a request must end. */
const PER_CALL = 20;
/** Ids named in one query. */
const IDS = 50;
/** Rows read at a time. */
const ROWS = 500;
/** The most conflicts one document's page is told about. */
const PER_DOC = 100;

/** One document's side: its words (none when it is about all of the document), and what they should say if the other stands. */
export interface ConflictSide {
  docId: string;
  quote: string;
  correction: string | null;
}

/** An open conflict, seen from one of its documents. */
export interface ConflictOf {
  vaultId: string;
  id: string;
  reason: string;
  newer: "this" | "other" | null;
  mine: ConflictSide;
  other: ConflictSide;
}

interface Row {
  vault_id: string;
  finding_id: string;
  kind: "conflict" | "outdated";
  doc_id: string;
  /** The passage, or empty when all of the document is out of date. */
  quote: string;
  correction: string | null;
  other_id: string;
  other_quote: string;
  other_correction: string | null;
  reason: string;
  state: "open" | "changed" | "settled" | "skipped";
  /** Every passage it is about, with its whole anchor. Null in a row from before these were kept, or that no run found. */
  targets: MarkdreamTarget[] | null;
  evidence: MarkdreamPlace[] | null;
}

async function inIds(ids: readonly string[], work: (some: string[]) => Promise<void>): Promise<void> {
  for (let i = 0; i < ids.length; i += IDS) await work(ids.slice(i, i + IDS));
}

/** A public page that shows its document's current text, because it was published before versions were pinned. */
async function showsLiveText(row: DocumentRow): Promise<boolean> {
  const { data, error } = await supabase.schema("docs").from("documents").select("id").eq("tab_group_id", row.tab_group_id).not("published_at", "is", null).limit(1);
  if (error) throw error;
  return data.length > 0 && (await readDocCrdt(row.id, row.content, pinnedVersion)) === null;
}

/**
 * What became of the dream's earlier corrections to this document. "changed":
 * it has corrected this passage before, for this document or another it
 * disagrees with. "gone": it put in what the same passage of the other document
 * says, and that is not in the text any more, because a person rejected it.
 * Rejecting can bring back words the dream never saw, those from before an edit
 * that was itself not accepted, so the passage alone does not tell.
 */
async function correctedBefore(vaultId: string, side: ConflictSide, other: ConflictSide, text: string): Promise<"changed" | "gone" | null> {
  const { data, error } = await db().select("quote, correction, other_id, other_quote").eq("vault_id", vaultId).eq("doc_id", side.docId).eq("state", "changed");
  if (error) throw error;
  const rows = data as Pick<Row, "quote" | "correction" | "other_id" | "other_quote">[];
  if (rows.some((r) => r.quote === side.quote)) return "changed";
  return rows.some((r) => r.other_id === other.docId && r.other_quote === other.quote && r.correction !== null && offsetForQuote(text, r.correction) === null) ? "gone" : null;
}

/** Correct the outdated passage. `open` when only a person can: no safe wording, nobody could reject it, it would change a public page, or they rejected it before. */
async function correct(vaultId: string, side: ConflictSide, other: ConflictSide, source: string, notes: RunNotes): Promise<Row["state"]> {
  if (side.correction === null) return "open";
  const row = await getDocument(side.docId);
  if (!row) return "skipped";
  const before = await correctedBefore(vaultId, side, other, await readDocCrdt(row.id, row.content, getMarkdown));
  if (before) return before === "changed" ? "changed" : "open";
  if (await showsLiveText(row)) return "open";
  const outcome = await editAsDream(vaultId, side.docId, { quote: side.quote, insert: side.correction }, `Updated from ${source}`);
  if (outcome === "edited") {
    notes.documents.add(side.docId);
    return "changed";
  }
  return outcome === "moved_on" || outcome === "not_found" ? "skipped" : "open";
}

/** Is it about all of a document, which another one replaced? */
const isWhole = (row: Pick<Row, "quote">) => row.quote === "";

/** A finding about two documents that disagree, with the first passage of each. */
interface Disagreement {
  finding: MarkdreamFinding;
  kind: Row["kind"];
  /** The outdated one, when one is. */
  side: MarkdreamTarget;
  other: MarkdreamTarget;
}

/** The places two documents disagree, among what a run found. One that starts on a later day waits for it. */
function disagreementsIn(findings: readonly MarkdreamFinding[]): Disagreement[] {
  return findings.flatMap((finding) => {
    if ((finding.kind !== "conflict" && finding.kind !== "outdated") || finding.from) return [];
    const [side] = finding.targets;
    const other = [...finding.targets, ...finding.evidence].find((p) => p.id !== side.id)!;
    return [{ finding, kind: finding.kind, side, other }];
  });
}

/** Act on one disagreement and keep what was done. One that was open before (`again`) may have been settled by a person since: theirs stands. */
async function applyOne(vaultId: string, { finding, kind, side, other }: Disagreement, again: boolean, notes: RunNotes): Promise<void> {
  if (again) {
    const { data, error } = await db().select("finding_id").eq("vault_id", vaultId).eq("finding_id", finding.id).eq("state", "open");
    if (error) throw error;
    if (data.length === 0) return;
  }
  const row: Omit<Row, "state"> = {
    vault_id: vaultId,
    finding_id: finding.id,
    kind,
    doc_id: side.id,
    quote: side.anchor?.exact ?? "",
    correction: side.newText ?? null,
    other_id: other.id,
    other_quote: other.anchor!.exact,
    other_correction: other.newText ?? null,
    reason: finding.reason,
    targets: finding.targets,
    evidence: finding.evidence,
  };
  let state: Row["state"] = "open";
  if (kind === "outdated" && !isWhole(row)) {
    try {
      state = await correct(vaultId, { docId: row.doc_id, quote: row.quote, correction: row.correction }, { docId: row.other_id, quote: row.other_quote, correction: row.other_correction }, other.title, notes);
    } catch (e) {
      // One document that cannot be changed must not keep the rest of the run from being saved.
      logFailure("correcting an outdated passage", e);
      state = "skipped";
    }
  }
  const { error } = again
    ? await db().update({ ...row, state }).eq("vault_id", vaultId).eq("finding_id", finding.id).eq("state", "open")
    : await db().upsert({ ...row, state }, { onConflict: "vault_id,finding_id" });
  if (error) throw error;
  if (!again && state !== "skipped") notes.findings.add(finding.id);
}

/** Record a disagreement nobody's dream found: the one a new account's first documents arrive with. A person settles it like any other. */
export async function openConflictBetween(vaultId: string, found: { id: string; reason: string; sides: [ConflictSide, ConflictSide] }): Promise<void> {
  const [side, other] = found.sides;
  const row: Row = {
    vault_id: vaultId,
    finding_id: found.id,
    kind: "conflict",
    doc_id: side.docId,
    quote: side.quote,
    correction: side.correction,
    other_id: other.docId,
    other_quote: other.quote,
    other_correction: other.correction,
    reason: found.reason,
    state: "open",
    targets: null,
    evidence: null,
  };
  const { error } = await db().upsert(row, { onConflict: "vault_id,finding_id" });
  if (error) throw error;
}

/** Of these documents, the ones the vault's dream still reads. */
async function stillRead(vaultId: string, docIds: readonly string[]): Promise<Set<string>> {
  const read = new Set<string>();
  await inIds(docIds, async (some) => {
    for (const id of (await stillInKnowledge(vaultId, some)).keys()) read.add(id);
  });
  return read;
}

/**
 * Act on what a run found, some at a time. False when there is more to do:
 * call again. An open one is acted on again when the run says something else of
 * it, as when a change it rests on has been accepted. The last call also drops the open conflicts the run no longer
 * found, because someone fixed a side. An agent does not look at all of them
 * again, so there the ones it says are `settled` go, and those of the documents
 * it is through with whose words someone has changed: it is not told of these,
 * and reports a new one when they disagree still. What it did is added to
 * `notes`.
 */
export async function applyFindings(vaultId: string, result: Pick<MarkdreamResult, "findings" | "unchecked"> | Pick<MarkdreamAgentResult, "findings" | "settled" | "done">, notes: RunNotes): Promise<boolean> {
  const reported = disagreementsIn(result.findings);
  const read = await stillRead(vaultId, [...new Set(reported.flatMap((d) => [d.side.id, d.other.id]))]);
  const theirs = reported.filter((d) => read.has(d.side.id) && read.has(d.other.id));
  const done = new Map<string, Pick<Row, "kind" | "reason" | "state">>();
  await inIds(theirs.map((d) => d.finding.id), async (ids) => {
    const { data, error } = await db().select("finding_id, kind, reason, state").eq("vault_id", vaultId).in("finding_id", ids);
    if (error) throw error;
    for (const r of data as Pick<Row, "finding_id" | "kind" | "reason" | "state">[]) done.set(r.finding_id, r);
  });
  // What is marked as out of date as a whole has no passages to put right.
  const replaced = await replacedIn(vaultId);
  for (const d of theirs) if (!d.side.anchor && done.get(d.finding.id)?.state !== "settled") replaced.add(d.side.id);
  const found = theirs.filter((d) => !d.side.anchor || (!replaced.has(d.side.id) && !replaced.has(d.other.id)));
  const left = found.filter((d) => {
    const row = done.get(d.finding.id);
    return !row || (row.state === "open" && (row.kind !== d.kind || row.reason !== d.finding.reason));
  });
  // One after another: two of them may be about the same document.
  for (const d of left.slice(0, PER_CALL)) await applyOne(vaultId, d, done.has(d.finding.id), notes);
  if (left.length > PER_CALL) return false;

  const known = new Set(found.map((d) => d.finding.id));
  if ("settled" in result) {
    const over = [...(await rewrittenIn(vaultId, result.done)), ...(await passagesOpenIn(vaultId, replaced))];
    await dropOpen(vaultId, [...new Set([...result.settled, ...over])].filter((id) => !known.has(id)), notes);
    return true;
  }
  // What an unchecked document disagrees with was not reported, which says nothing about it.
  const notRead = new Set(result.unchecked);
  const { data, error } = await db().select("finding_id, doc_id, quote, other_id").eq("vault_id", vaultId).eq("state", "open");
  if (error) throw error;
  // The fixed steps compare passages, so they say nothing of a whole document.
  const fixed = (data as Pick<Row, "finding_id" | "doc_id" | "quote" | "other_id">[]).filter((r) => !isWhole(r) && !known.has(r.finding_id) && !notRead.has(r.doc_id) && !notRead.has(r.other_id));
  await dropOpen(vaultId, fixed.map((r) => r.finding_id), notes);
  return true;
}

/** The documents of a vault that are marked as out of date as a whole. */
async function replacedIn(vaultId: string): Promise<Set<string>> {
  const { data, error } = await db().select("doc_id").eq("vault_id", vaultId).eq("state", "open").eq("quote", "");
  if (error) throw error;
  return new Set(data.map((r) => r.doc_id as string));
}

/** The open conflicts about passages of these documents. */
async function passagesOpenIn(vaultId: string, docIds: ReadonlySet<string>): Promise<string[]> {
  if (docIds.size === 0) return [];
  const { data, error } = await db().select("finding_id, doc_id, other_id").eq("vault_id", vaultId).eq("state", "open").neq("quote", "");
  if (error) throw error;
  return data.filter((r) => docIds.has(r.doc_id) || docIds.has(r.other_id)).map((r) => r.finding_id as string);
}

/** The open conflicts of these documents that no longer stand: the words of a side were changed. */
async function rewrittenIn(vaultId: string, docIds: readonly string[]): Promise<string[]> {
  const through = new Set(docIds);
  const { data, error } = await db().select("finding_id, doc_id, quote, other_id, other_quote").eq("vault_id", vaultId).eq("state", "open");
  if (error) throw error;
  const theirs = (data as Pick<Row, "finding_id" | "doc_id" | "quote" | "other_id" | "other_quote">[]).filter((r) => through.has(r.doc_id) || through.has(r.other_id));
  const stand = new Set((await standing(vaultId, theirs)).map((r) => r.finding_id));
  return theirs.filter((r) => !stand.has(r.finding_id)).map((r) => r.finding_id);
}

/** Drop these conflicts, where a person has not settled them, and count them in `notes`. */
async function dropOpen(vaultId: string, ids: readonly string[], notes: RunNotes): Promise<void> {
  await inIds(ids, async (some) => {
    const { data, error } = await db().delete().eq("vault_id", vaultId).eq("state", "open").in("finding_id", some).select("finding_id");
    if (error) throw error;
    notes.resolved += data.length;
  });
}

/** Try again the ones whose text had moved on: the next run reads it as it is now. */
export async function retrySkippedConflicts(vaultId: string): Promise<void> {
  const { error } = await db().delete().eq("vault_id", vaultId).eq("state", "skipped");
  if (error) throw error;
}

/** Drop what was kept about documents the dream may not read any more: it quotes them. */
export async function dropConflictsFor(vaultId: string, docIds: readonly string[]): Promise<void> {
  for (const column of ["doc_id", "other_id"] as const) {
    const { error } = await db().delete().eq("vault_id", vaultId).in(column, [...docIds]);
    if (error) throw error;
  }
}

/** A row's passages as they were kept, or as much as a row from before that says. */
function passagesOf(row: Row, titles: ReadonlyMap<string, string>): Pick<DreamFinding, "targets" | "evidence"> {
  const passage = ({ in: where, id, title, anchor }: MarkdreamPlace): DreamPassage => ({ in: where, id, title: titles.get(id) ?? title, anchor: anchor && { exact: anchor.exact, prefix: anchor.prefix, suffix: anchor.suffix, line: anchor.line } });
  const quoted = (id: string, exact: string, newText: string | null): MarkdreamTarget => ({ in: "document", id, title: "", anchor: { exact, prefix: "", suffix: "", line: 0 }, ...(newText !== null && { newText }) });
  const targets = row.targets ?? [quoted(row.doc_id, row.quote, row.correction), quoted(row.other_id, row.other_quote, row.other_correction)];
  return { targets: targets.map((t) => ({ ...passage(t), new_text: t.newText ?? null })), evidence: (row.evidence ?? []).map(passage) };
}

/**
 * What the dream found in a vault, newest first: every place two documents
 * disagree, and what became of it. Only between documents that are in
 * Knowledge now, and as the last run that read them found it: a passage
 * someone has fixed since is there until the next run.
 */
export async function findingsOf(vaultId: string): Promise<DreamFinding[]> {
  const rows: (Row & { created_at: string })[] = [];
  for (let from = 0; ; from += ROWS) {
    const { data, error } = await db().select("*").eq("vault_id", vaultId).neq("state", "skipped").order("created_at", { ascending: false }).order("finding_id").range(from, from + ROWS - 1);
    if (error) throw error;
    rows.push(...(data as typeof rows));
    if (data.length < ROWS) break;
  }
  const pages = new Map((await livePages(vaultId)).map((p) => [p.pageId, p]));
  const placesIn = (row: Row) => [...(row.targets ?? []), ...(row.evidence ?? [])];
  const read = await stillRead(vaultId, [...new Set(rows.flatMap((r) => [r.doc_id, r.other_id, ...placesIn(r).flatMap((p) => (p.in === "document" ? [p.id] : []))]))]);
  const titles = new Map<string, string>();
  await inIds([...read], async (some) => {
    const { data, error } = await supabase.schema("docs").from("documents").select("id, title").in("id", some);
    if (error) throw error;
    for (const d of data) titles.set(d.id, d.title);
  });
  return rows.flatMap((row) => {
    // Nothing of a document made private since, not even its title.
    if (!read.has(row.doc_id) || !read.has(row.other_id) || placesIn(row).some((p) => p.in === "document" && !read.has(p.id))) return [];
    const { targets, evidence } = passagesOf(row, titles);
    // A page is known outside by its document.
    const there = <P extends DreamPassage>(places: P[]): P[] =>
      places.flatMap((p) => {
        if (p.in === "document") return [p];
        const page = pages.get(p.id);
        return page ? [{ ...p, id: page.docId, title: page.title }] : [];
      });
    return [{ id: row.finding_id, kind: row.kind, state: row.state as DreamFinding["state"], reason: row.reason, created_at: row.created_at, targets: there(targets), evidence: there(evidence) }];
  });
}

/** A row as `docId`, one of its two documents, sees it. */
function seenFrom(row: Row, docId: string): ConflictOf {
  const side = { docId: row.doc_id, quote: row.quote, correction: row.correction };
  const other = { docId: row.other_id, quote: row.other_quote, correction: row.other_correction };
  const first = row.doc_id === docId;
  return {
    vaultId: row.vault_id,
    id: row.finding_id,
    reason: row.reason,
    // An outdated passage is kept as the row's own side.
    newer: row.kind === "conflict" ? null : first ? "other" : "this",
    mine: first ? side : other,
    other: first ? other : side,
  };
}

/** Those of a vault's conflicts whose two documents are still in Knowledge, and still say what they said. */
async function standing<R extends Pick<Row, "doc_id" | "quote" | "other_id" | "other_quote">>(vaultId: string, rows: readonly R[]): Promise<R[]> {
  const texts = new Map<string, string>();
  const read = await stillRead(vaultId, [...new Set(rows.flatMap((r) => [r.doc_id, r.other_id]))]);
  const quoted = new Set(rows.flatMap((r) => (isWhole(r) ? [] : [r.doc_id, r.other_id])));
  await Promise.all(
    [...read].filter((id) => quoted.has(id)).map(async (id) => {
      const doc = await getDocument(id);
      if (doc) texts.set(id, await readDocCrdt(id, doc.content, getMarkdown));
    }),
  );
  const says = (id: string, quote: string) => offsetForQuote(texts.get(id) ?? "", quote) !== null;
  // A whole document stays replaced however either is worded, until a person or the dream says otherwise.
  return rows.filter((r) => (isWhole(r) ? read.has(r.doc_id) && read.has(r.other_id) : says(r.doc_id, r.quote) && says(r.other_id, r.other_quote)));
}

/**
 * A document's open conflicts: both documents still in Knowledge, and both
 * still saying what they said. Who may open the other document is for the
 * caller to check.
 */
export async function conflictsOf(docId: string): Promise<ConflictOf[]> {
  const { data, error } = await db().select("*").eq("state", "open").or(`doc_id.eq.${docId},other_id.eq.${docId}`).order("created_at").limit(PER_DOC);
  if (error) throw error;
  const rows = data as Row[];
  if (rows.length === 0) return [];
  return (await standing(rows[0].vault_id, rows)).map((r) => seenFrom(r, docId));
}

/** The conflict that says all of a document is out of date, with the one that replaced it. Null: nothing says so. */
export async function replacementOf(docId: string): Promise<ConflictOf | null> {
  const { data, error } = await db().select("*").eq("state", "open").eq("doc_id", docId).eq("quote", "").order("created_at", { ascending: false });
  if (error) throw error;
  const rows = data as Row[];
  if (rows.length === 0) return null;
  const [row] = await standing(rows[0].vault_id, rows);
  return row ? seenFrom(row, docId) : null;
}

/** Did a person say that a document still holds, after the dream had called all of it out of date? */
export async function saidToHold(docId: string): Promise<boolean> {
  const { data, error } = await db().select("finding_id").eq("state", "settled").eq("doc_id", docId).eq("quote", "").limit(1);
  if (error) throw error;
  return data.length > 0;
}

/** One open conflict of a document's, or null when there is none with that id (any more). */
export async function openConflict(docId: string, id: string): Promise<ConflictOf | null> {
  return (await conflictsOf(docId)).find((c) => c.id === id) ?? null;
}

/**
 * Settle a conflict the way a person chose. Keeping a side writes what it
 * says into the other document, as that person's edit, and already accepted:
 * they just chose it, so no dream should call it "not accepted yet". False when
 * the text moved on in the meantime: nothing was changed.
 */
export async function settleConflict(conflict: ConflictOf, choice: ConflictChoice, by: Extract<Actor, { userId: string }>): Promise<boolean> {
  if (choice !== "both") {
    const loser = choice === "this" ? conflict.other : conflict.mine;
    const row = await getDocument(loser.docId);
    if (!row || loser.correction === null) return false;
    const edit = { quote: loser.quote, insert: loser.correction };
    const { result } = await editDocCrdt(row.id, row.content, { actor: by }, (doc) => {
      if (offsetForQuote(getMarkdown(doc), edit.quote) === null) return false;
      applyAcceptedEdit(doc, edit);
      return true;
    });
    if (!result) return false;
    await nudgeDocText(row.id);
  }
  const { error } = await db().update({ state: "settled", settled_by: by.userId }).eq("vault_id", conflict.vaultId).eq("finding_id", conflict.id).eq("state", "open");
  if (error) throw error;
  return true;
}
