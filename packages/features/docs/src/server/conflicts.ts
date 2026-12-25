import { logFailure } from "@markbase/shared/failure";
import { supabase } from "@markbase/server/supabase";
import { offsetForQuote, getMarkdown, applyAcceptedEdit, pinnedVersion, type ConflictChoice } from "@markbase/shared/docs";
import type { Actor } from "./auth";
import { editDocCrdt, readDocCrdt } from "./doc-crdt";
import { getDocument, type DocumentRow } from "./documents";
import { editAsDream, stillInKnowledge } from "./dream-files";
import { nudgeDocText } from "./sync-nudges";
import type { ZerothAgentResult, ZerothFinding, ZerothPlace, ZerothResult, ZerothTarget } from "./zeroth";

// What becomes of each place a dream found two documents disagree.
//
// When one document plainly replaces what the other says, the outdated
// passage is corrected at once, as a tracked change a person can reject. When
// nothing says which one stands, neither text is touched: the passage is
// marked in both documents until a person chooses (a conflict that is open).
//
// Zeroth reports a disagreement on every run until one side is fixed, so what
// was done is kept: a correction a person rejected is not made again, and a
// conflict they settled is not shown again.

const TABLE = "dream_findings";
const db = () => supabase.schema("docs").from(TABLE);

/** Disagreements handled in one call: each may open and save a document, and a request must end. */
const PER_CALL = 20;
/** Ids named in one query. */
const IDS = 50;
/** The most conflicts one document's page is told about. */
const PER_DOC = 100;

/** One document's side: its words, and what they should say if the other stands. */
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
  quote: string;
  correction: string | null;
  other_id: string;
  other_quote: string;
  other_correction: string | null;
  reason: string;
  state: "open" | "changed" | "settled" | "skipped";
  /** Every passage it is about, with its whole anchor. Null in a row from before these were kept, or that no run found. */
  targets: ZerothTarget[] | null;
  evidence: ZerothPlace[] | null;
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
async function correct(vaultId: string, side: ConflictSide, other: ConflictSide, source: string): Promise<Row["state"]> {
  if (side.correction === null) return "open";
  const row = await getDocument(side.docId);
  if (!row) return "skipped";
  const before = await correctedBefore(vaultId, side, other, await readDocCrdt(row.id, row.content, getMarkdown));
  if (before) return before === "changed" ? "changed" : "open";
  if (await showsLiveText(row)) return "open";
  const outcome = await editAsDream(vaultId, side.docId, { quote: side.quote, insert: side.correction }, `Updated from ${source}`);
  if (outcome === "edited") return "changed";
  return outcome === "moved_on" || outcome === "not_found" ? "skipped" : "open";
}

/** A finding about two documents that disagree, with the first passage of each. */
interface Disagreement {
  finding: ZerothFinding;
  kind: Row["kind"];
  /** The outdated one, when one is. */
  side: ZerothTarget;
  other: ZerothTarget;
}

/** The places two documents disagree, among what a run found. One that starts on a later day waits for it. */
function disagreementsIn(findings: readonly ZerothFinding[]): Disagreement[] {
  return findings.flatMap((finding) => {
    if ((finding.kind !== "conflict" && finding.kind !== "outdated") || finding.from) return [];
    const [side] = finding.targets;
    const other = [...finding.targets, ...finding.evidence].find((p) => p.id !== side.id)!;
    return [{ finding, kind: finding.kind, side, other }];
  });
}

/** Act on one disagreement and keep what was done. One that was open before (`again`) may have been settled by a person since: theirs stands. */
async function applyOne(vaultId: string, { finding, kind, side, other }: Disagreement, again: boolean): Promise<void> {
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
    quote: side.anchor!.exact,
    correction: side.newText ?? null,
    other_id: other.id,
    other_quote: other.anchor!.exact,
    other_correction: other.newText ?? null,
    reason: finding.reason,
    targets: finding.targets,
    evidence: finding.evidence,
  };
  let state: Row["state"] = "open";
  if (kind === "outdated") {
    try {
      state = await correct(vaultId, { docId: row.doc_id, quote: row.quote, correction: row.correction }, { docId: row.other_id, quote: row.other_quote, correction: row.other_correction }, other.title);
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
 * again, so there only the ones it says are `settled` go.
 */
export async function applyFindings(vaultId: string, result: Pick<ZerothResult, "findings" | "unchecked"> | Pick<ZerothAgentResult, "findings" | "settled">): Promise<boolean> {
  const reported = disagreementsIn(result.findings);
  const read = await stillRead(vaultId, [...new Set(reported.flatMap((d) => [d.side.id, d.other.id]))]);
  const found = reported.filter((d) => read.has(d.side.id) && read.has(d.other.id));
  const done = new Map<string, Pick<Row, "kind" | "reason" | "state">>();
  await inIds(found.map((d) => d.finding.id), async (ids) => {
    const { data, error } = await db().select("finding_id, kind, reason, state").eq("vault_id", vaultId).in("finding_id", ids);
    if (error) throw error;
    for (const r of data as Pick<Row, "finding_id" | "kind" | "reason" | "state">[]) done.set(r.finding_id, r);
  });
  const left = found.filter((d) => {
    const row = done.get(d.finding.id);
    return !row || (row.state === "open" && (row.kind !== d.kind || row.reason !== d.finding.reason));
  });
  // One after another: two of them may be about the same document.
  for (const d of left.slice(0, PER_CALL)) await applyOne(vaultId, d, done.has(d.finding.id));
  if (left.length > PER_CALL) return false;

  const known = new Set(found.map((d) => d.finding.id));
  if ("settled" in result) {
    await dropOpen(vaultId, result.settled.filter((id) => !known.has(id)));
    return true;
  }
  // What an unchecked document disagrees with was not reported, which says nothing about it.
  const notRead = new Set(result.unchecked);
  const { data, error } = await db().select("finding_id, doc_id, other_id").eq("vault_id", vaultId).eq("state", "open");
  if (error) throw error;
  const fixed = (data as Pick<Row, "finding_id" | "doc_id" | "other_id">[]).filter((r) => !known.has(r.finding_id) && !notRead.has(r.doc_id) && !notRead.has(r.other_id));
  await dropOpen(vaultId, fixed.map((r) => r.finding_id));
  return true;
}

/** Drop these conflicts, where a person has not settled them. */
async function dropOpen(vaultId: string, ids: readonly string[]): Promise<void> {
  await inIds(ids, async (some) => {
    const { error } = await db().delete().eq("vault_id", vaultId).eq("state", "open").in("finding_id", some);
    if (error) throw error;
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
  const texts = new Map<string, string>();
  const read = await stillRead(rows[0].vault_id, [...new Set(rows.flatMap((r) => [r.doc_id, r.other_id]))]);
  await Promise.all(
    [...read].map(async (id) => {
      const doc = await getDocument(id);
      if (doc) texts.set(id, await readDocCrdt(id, doc.content, getMarkdown));
    }),
  );
  const says = (id: string, quote: string) => offsetForQuote(texts.get(id) ?? "", quote) !== null;
  return rows.filter((r) => says(r.doc_id, r.quote) && says(r.other_id, r.other_quote)).map((r) => seenFrom(r, docId));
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
