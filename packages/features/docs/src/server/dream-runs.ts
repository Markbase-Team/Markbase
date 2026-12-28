import { supabase } from "@markbase/server/supabase";
import { flagsFor } from "@markbase/server/flags";
import type { DreamCredit, DreamPageStatus, DreamRunStatus, DreamRunSummary, DreamSpending } from "@markbase/shared/docs";
import { hasFilesToDream } from "./dream-files";
import { dreamPrice, markdreamConfigured, type DreamPrice } from "./markdream";
import { accountMadeAt, awaitsDreamIntro } from "./users";
import { getVault, listVaultsForUser } from "./vaults";

// Every run a vault's dream has had, and what each changed: docs.dream_runs.
//
// Markdream forgets a result once it is saved, so what a run did is noted here
// while it is saved, over as many calls as that takes. Ids only: a title or a
// text would still be here after its document was made private.

const db = () => supabase.schema("docs").from("dream_runs");

/** The most runs a list answers with. */
const LISTED = 100;

const DAY_MS = 24 * 60 * 60_000;
/** How long an account's credit lasts. */
const CREDIT_DAYS = 7;
/** Less than this, in dollars, is no run: Markdream makes no request that could take it past its limit, and one answer may cost about this much. */
const SMALLEST_RUN = 0.5;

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
export type RunRefusal = "credit_used" | "credit_over" | "other_run_going" | "too_many_today";

/** A run that was paid from an account's credit. */
export type CreditRun = Pick<DreamRunRow, "id" | "vault_id" | "status"> & { /** What its models cost, in dollars. */ cost: number | null };

/** What is left of an account's credit, and until when. */
export interface CreditLeft {
  state: DreamCredit["state"];
  /** In dollars, as its owner sees it. */
  left: number;
  /** What a run may cost before it is all spent, in dollars. For us alone. */
  most: number;
  endsAt: Date;
}

/**
 * An account's credit is given once and never again. Its days begin when the
 * account was made, or for one that was there before, when dreams were first
 * offered. A run is charged from what it really cost, times the rate. One that
 * ended before anyone knew its cost is charged what was last heard of it, or
 * nothing: a crash of ours is not theirs to pay for.
 */
export function creditLeft({ credit, rate, since }: DreamPrice, madeAt: Date, runs: readonly CreditRun[], now = new Date()): CreditLeft {
  const endsAt = new Date(Math.max(madeAt.getTime(), since.getTime()) + CREDIT_DAYS * DAY_MS);
  const left = Math.max(0, credit - runs.reduce((sum, r) => sum + (r.cost ?? 0) * rate, 0));
  const most = left / rate;
  return { state: most < SMALLEST_RUN ? "used" : now >= endsAt ? "over" : "open", left, most, endsAt };
}

/** Is it going? One whose vault was deleted never ends. */
const isGoing = (r: CreditRun) => r.status === "running" && r.vault_id !== null;

/** Does this account have dreams in its vaults? The instance has to be able to run them, and the `dreams` flag to be on for the account. */
export const dreamsOnFor = async (ownerId: string): Promise<boolean> => markdreamConfigured() && (await flagsFor(ownerId)).includes("dreams");

const isUnlimited = async (ownerId: string) => (await flagsFor(ownerId)).includes("unlimited-dreams");

/** The runs an account paid for with its credit, oldest first. */
async function creditRuns(ownerId: string): Promise<CreditRun[]> {
  const { data, error } = await db().select("id, vault_id, status, cost").eq("free", true).eq("owner_id", ownerId).order("started_at").order("id");
  if (error) throw error;
  return data as CreditRun[];
}

const leftOf = async (ownerId: string, runs: readonly CreditRun[]) => creditLeft(dreamPrice(), await accountMadeAt(ownerId), runs);

/** An account's credit, as the app tells its owner. Null for one that has no limit. */
export async function creditOf(ownerId: string): Promise<DreamCredit | null> {
  if (await isUnlimited(ownerId)) return null;
  const { state, left, endsAt } = await leftOf(ownerId, await creditRuns(ownerId));
  return { state, left, total: dreamPrice().credit, ends_at: endsAt.toISOString() };
}

/** An account's credit, and what each of its dreams took from it, newest first. */
export async function spendingOf(ownerId: string): Promise<DreamSpending> {
  const credit = await creditOf(ownerId);
  if (!credit) return { credit, introduce: null, dreams: [] };
  const { data, error } = await db().select("id, status, cost, started_at, vaults(name)").eq("free", true).eq("owner_id", ownerId).order("started_at", { ascending: false }).limit(LISTED);
  if (error) throw error;
  const { rate } = dreamPrice();
  const rows = data as unknown as (Pick<DreamRunRow, "id" | "status" | "started_at"> & { cost: number | null; vaults: { name: string } | null })[];
  const told = credit.state !== "open" || rows.length > 0 || !(await awaitsDreamIntro(ownerId));
  return { credit, introduce: told ? null : await vaultsToRead(ownerId), dreams: rows.map(({ id, status, cost, started_at, vaults }) => ({ id, vault: vaults?.name ?? null, started_at, status, charged: (cost ?? 0) * rate })) };
}

/** The vaults an account owns with something in them for a dream to read. */
async function vaultsToRead(ownerId: string): Promise<string[]> {
  const vaults = await listVaultsForUser(ownerId);
  const found = await Promise.all(vaults.map((v) => hasFilesToDream(v.id)));
  return vaults.filter((_, i) => found[i]).map((v) => v.id);
}

/** May this account start a dream, and what may it cost, in dollars? Null for one that has no limit. */
export async function mayRun(ownerId: string): Promise<{ most: number | null } | { refused: Exclude<RunRefusal, "other_run_going"> } | { refused: "other_run_going"; vaultId: string }> {
  if (await isUnlimited(ownerId)) return { most: null };
  const runs = await creditRuns(ownerId);
  const left = await leftOf(ownerId, runs);
  if (left.state !== "open") return { refused: left.state === "used" ? "credit_used" : "credit_over" };
  // It may spend all that is left, so nothing is left for another until it ends.
  const going = runs.find(isGoing);
  if (going) return { refused: "other_run_going", vaultId: going.vault_id! };
  const most = Math.min(left.most, await leftToday());
  return most < SMALLEST_RUN ? { refused: "too_many_today" } : { most };
}

/** What the runs on a credit may still cost us today, over all accounts. One that is not over, or whose cost nobody knows, counts as the most it can be. */
async function leftToday(): Promise<number> {
  const { daily, run } = dreamPrice();
  const { data, error } = await db().select("status, cost").eq("free", true).gt("started_at", new Date(Date.now() - DAY_MS).toISOString());
  if (error) throw error;
  const counted = ({ status, cost }: Pick<CreditRun, "status" | "cost">) => (status === "running" ? run : (cost ?? (status === "failed" ? 0 : run)));
  return (data as Pick<CreditRun, "status" | "cost">[]).reduce((left, r) => left - counted(r), daily);
}

/** Did another of the account's runs begin just before this one, on the same credit? Asked once this one is noted, so of two at the same time one hears of the other. */
export async function isSecondRun(ownerId: string, runId: string): Promise<boolean> {
  return (await creditRuns(ownerId)).find(isGoing)?.id !== runId;
}

/** Note that a run began. Two calls that start the same one note it once. */
export async function noteRun(id: string, vault: { id: string; owner_id: string }, free: boolean): Promise<void> {
  const { error } = await db().upsert({ id, vault_id: vault.id, owner_id: vault.owner_id, free }, { onConflict: "id", ignoreDuplicates: true });
  if (error) throw error;
}

/** Note what a run has cost so far, in dollars: it is what its owner is charged if we never hear how it ended. */
export async function noteCost(id: string, cost: number | null): Promise<void> {
  if (cost === null) return;
  const { error } = await db().update({ cost }).eq("id", id);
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

export type RunEnd = Pick<DreamRunRow, "error"> & { status: Exclude<DreamRunStatus, "running">; /** Left out when it is not known: what was last heard of it stays. */ cost?: number } & Partial<Pick<DreamRunRow, "ended_by" | "documents_read" | "changed_pages" | "failed_documents">>;

/** The run is over, and what it found is saved. */
export async function endRun(id: string, end: RunEnd): Promise<void> {
  const { error } = await db().update({ ...end, ended_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
}

/** A vault's runs, newest first. */
export async function runsOf(vaultId: string, most = LISTED): Promise<DreamRunRow[]> {
  const { data, error } = await db().select("*").eq("vault_id", vaultId).order("started_at", { ascending: false }).limit(most);
  if (error) throw error;
  return data as DreamRunRow[];
}

/** Does this vault have a dream: one its owner can start here, or one that has run? */
export async function hasDream(vaultId: string): Promise<boolean> {
  const vault = await getVault(vaultId);
  if (!vault) return false;
  if (await dreamsOnFor(vault.owner_id)) return true;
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
