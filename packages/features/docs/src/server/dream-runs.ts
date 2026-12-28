import { supabase } from "@markbase/server/supabase";
import { flagsFor } from "@markbase/server/flags";
import type { DreamPageStatus, DreamRunStatus, DreamRunSummary } from "@markbase/shared/docs";
import { markdreamConfigured } from "./markdream";

// Every run a vault's dream has had, and what each changed: docs.dream_runs.
//
// Markdream forgets a result once it is saved, so what a run did is noted here
// while it is saved, over as many calls as that takes. Ids only: a title or a
// text would still be here after its document was made private.

const db = () => supabase.schema("docs").from("dream_runs");

/** The most runs a list answers with. */
const LISTED = 100;

/** An account may try the dream once, on a vault of this many documents at most. */
export const FREE_DOCUMENTS = 15;
/** Free runs a day, over all accounts: what the free ones may cost us together. */
const FREE_RUNS_A_DAY = 3;
const DAY_MS = 24 * 60 * 60_000;

export interface DreamRunRow {
  id: string;
  vault_id: string | null;
  status: DreamRunStatus;
  error: string | null;
  ended_by: DreamRunSummary["ended_by"];
  started_at: string;
  ended_at: string | null;
  documents_read: number;
  changed_documents: string[];
  /** `id` is the dream's own id of the page. */
  changed_pages: { id: string; status: DreamPageStatus }[];
  new_findings: string[];
  resolved_findings: number;
  failed_documents: { id: string; error: string }[];
}

/** What a call that saves a run did, to be added to what earlier calls did. */
export interface RunNotes {
  documents: Set<string>;
  findings: Set<string>;
  resolved: number;
}

export const newRunNotes = (): RunNotes => ({ documents: new Set(), findings: new Set(), resolved: 0 });

/** Why an account may not start a dream. */
export type RunRefusal = "free_run_used" | "too_many_documents" | "too_many_today";

/** May this account start a dream of so many documents, and would it be its free one? */
export async function mayRun(ownerId: string, documents: () => Promise<number>): Promise<{ free: boolean } | { refused: RunRefusal }> {
  if ((await flagsFor(ownerId)).includes("unlimited-dreams")) return { free: false };
  const freeRuns = () => db().select("id", { count: "exact", head: true }).eq("free", true);
  // One that failed was no try.
  const used = await freeRuns().eq("owner_id", ownerId).neq("status", "failed");
  if (used.error) throw used.error;
  if (used.count) return { refused: "free_run_used" };
  if ((await documents()) > FREE_DOCUMENTS) return { refused: "too_many_documents" };
  const today = await freeRuns().gt("started_at", new Date(Date.now() - DAY_MS).toISOString());
  if (today.error) throw today.error;
  return (today.count ?? 0) >= FREE_RUNS_A_DAY ? { refused: "too_many_today" } : { free: true };
}

/** Note that a run began. Two calls that start the same one note it once. */
export async function noteRun(id: string, vault: { id: string; owner_id: string }, free: boolean): Promise<void> {
  const { error } = await db().upsert({ id, vault_id: vault.id, owner_id: vault.owner_id, free }, { onConflict: "id", ignoreDuplicates: true });
  if (error) throw error;
}

/** Add what one call saved. Only the call that has the saving may (see claimSaving), so nothing is lost between the read and the write. */
export async function addToRun(id: string, notes: RunNotes): Promise<void> {
  if (!notes.documents.size && !notes.findings.size && !notes.resolved) return;
  const { data, error } = await db().select("changed_documents, new_findings, resolved_findings").eq("id", id).maybeSingle();
  if (error) throw error;
  // A run from before runs were kept.
  if (!data) return;
  const row = data as Pick<DreamRunRow, "changed_documents" | "new_findings" | "resolved_findings">;
  const saved = await db()
    .update({
      changed_documents: [...new Set([...row.changed_documents, ...notes.documents])],
      new_findings: [...new Set([...row.new_findings, ...notes.findings])],
      resolved_findings: row.resolved_findings + notes.resolved,
    })
    .eq("id", id);
  if (saved.error) throw saved.error;
}

export type RunEnd = Pick<DreamRunRow, "error"> & { status: Exclude<DreamRunStatus, "running">; cost?: number | null } & Partial<Pick<DreamRunRow, "ended_by" | "documents_read" | "changed_pages" | "failed_documents">>;

/** The run is over, and what it found is saved. */
export async function endRun(id: string, end: RunEnd): Promise<void> {
  const { error } = await db().update({ ...end, ended_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
}

/** A vault's runs, newest first. */
export async function runsOf(vaultId: string): Promise<DreamRunRow[]> {
  const { data, error } = await db().select("*").eq("vault_id", vaultId).order("started_at", { ascending: false }).limit(LISTED);
  if (error) throw error;
  return data as DreamRunRow[];
}

/** Does this vault have a dream: one this instance can run, or one its owner ran on their computer? */
export async function hasDream(vaultId: string): Promise<boolean> {
  if (markdreamConfigured()) return true;
  const { data, error } = await db().select("id").eq("vault_id", vaultId).limit(1);
  if (error) throw error;
  return data.length > 0;
}

/** One of them, or null when this vault had no such run. */
export async function runOfVault(vaultId: string, id: string): Promise<DreamRunRow | null> {
  const { data, error } = await db().select("*").eq("vault_id", vaultId).eq("id", id).maybeSingle();
  if (error) throw error;
  return data as DreamRunRow | null;
}
