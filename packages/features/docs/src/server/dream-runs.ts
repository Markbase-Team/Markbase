import { supabase } from "@markbase/server/supabase";
import { paidPlanOf } from "@markbase/server/db/plans";
import { flagsFor } from "@markbase/server/flags";
import { partnerFor } from "@markbase/server/partners";
import { DREAM_CREDIT_DAYS, type DreamCredit, type DreamMonth, type DreamPageStatus, type DreamRunStatus, type DreamRunSummary, type DreamSpending } from "@markbase/shared/docs";
import { PARTNERS } from "@markbase/shared/partners";
import { planMonth } from "@markbase/shared/plans";
import { dreamedAMonth } from "@markbase/shared/pricing";
import { hasFilesToDream } from "./dream-files";
import { dreamPrice, markdreamConfigured, mostForRun, type DreamPrice } from "./markdream";
import { awaitsDreamIntro } from "./users";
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
  /** Page ids of the files it filled in. The run's end says so, with its other pages. */
  filled?: string[];
}

export const newRunNotes = (): RunNotes => ({ documents: new Set(), findings: new Set(), resolved: 0 });

/** Why an account may not start a dream. */
export type RunRefusal = "credit_used" | "credit_over" | "month_used" | "other_run_going" | "too_many_today";

/** What pays for a run: its owner's plan, by the document, or their credit, by what it cost. Null: nothing does, since they have no limit or do it themselves. */
export type PaidFrom = "month" | "credit" | null;

/** A run that was paid from an account's credit. */
export type CreditRun = Pick<DreamRunRow, "id" | "vault_id" | "status" | "started_at"> & { /** What its models cost, in dollars. */ cost: number | null };

/** A run that its owner's credit or month paid for. `monthly_documents`: null for one on the credit. */
type PaidRun = CreditRun & { free: boolean; monthly_documents: number | null };

/** What is left of an account's credit, and until when. */
export interface CreditLeft {
  state: DreamCredit["state"];
  /** In dollars, as its owner sees it. */
  left: number;
  /** What a run may cost before it is all spent, in dollars. For us alone. */
  most: number;
  endsAt: Date;
  /** Its days have not begun. */
  unused: boolean;
}

/**
 * An account's credit is given once and never again. Its days begin with the
 * first dream it pays for, since a dream only runs when a person asks for it:
 * nobody's credit ends before they have tried one. A run is charged from what
 * it really cost, times the rate. One that ended before anyone knew its cost is
 * charged what was last heard of it, or nothing: a crash of ours is not theirs
 * to pay for.
 */
export function creditLeft({ credit, rate }: Pick<DreamPrice, "credit" | "rate">, runs: readonly CreditRun[], now = new Date()): CreditLeft {
  // One that failed, or ended because the model did not answer, and cost nothing gave them nothing.
  const began = runs.filter((r) => r.status === "running" || (r.status === "failed" ? r.cost : r.cost !== 0)).map((r) => Date.parse(r.started_at));
  const endsAt = new Date(Math.min(now.getTime(), ...began) + DREAM_CREDIT_DAYS * DAY_MS);
  const left = Math.max(0, credit - runs.reduce((sum, r) => sum + (r.cost ?? 0) * rate, 0));
  const most = left / rate;
  return { state: most < SMALLEST_RUN ? "used" : now >= endsAt ? "over" : "open", left, most, endsAt, unused: began.length === 0 };
}

/** Is it going? One whose vault was deleted never ends. */
const isGoing = (r: CreditRun) => r.status === "running" && r.vault_id !== null;

/** Does this account have dreams in its vaults? The instance has to be able to run them, and the `dreams` flag to be on for the account. */
export const dreamsOnFor = async (ownerId: string): Promise<boolean> => markdreamConfigured() && (await flagsFor(ownerId)).includes("dreams");

const isUnlimited = async (ownerId: string) => (await flagsFor(ownerId)).includes("unlimited-dreams");

/** Which runs are paid ones. */
const PAID = "free.eq.true,monthly_documents.not.is.null";

/** The runs an account's credit or plan paid for, oldest first. */
async function paidRuns(ownerId: string): Promise<PaidRun[]> {
  const { data, error } = await db().select("id, vault_id, status, cost, started_at, free, monthly_documents").or(PAID).eq("owner_id", ownerId).order("started_at").order("id");
  if (error) throw error;
  return data as PaidRun[];
}

/** The credit this account gets once, in dollars: everyone's, and what the partner that sent them adds. An instance that gives none has nothing to add to. */
async function creditFor(ownerId: string): Promise<number> {
  const { credit } = dreamPrice();
  if (credit === 0) return 0;
  const { partner } = await partnerFor(ownerId);
  return credit + (partner ? PARTNERS[partner].extraDreamCredit : 0);
}

const leftOf = (credit: number, runs: readonly PaidRun[]) => creditLeft({ credit, rate: dreamPrice().rate }, runs.filter((r) => r.free));

/** What an account's plan has left of this month. Null for one with no plan that has dreams. A run counts for the month it began in. */
async function monthOf(ownerId: string, runs: readonly PaidRun[]): Promise<DreamMonth | null> {
  const paid = await paidPlanOf(ownerId);
  const total = paid ? dreamedAMonth(paid) : 0;
  if (!paid || paid.plan === "free" || total === 0) return null;
  const { from, until } = planMonth(paid.since);
  const read = runs.reduce((sum, r) => sum + (new Date(r.started_at) >= from ? (r.monthly_documents ?? 0) : 0), 0);
  return { plan: paid.plan, left: Math.max(0, total - read), total, renews_at: until.toISOString() };
}

/** What an account may still dream, as the app tells its owner. Both null for one that has no limit. With a plan, a credit is told of only while some of it can be spent. */
export async function allowanceOf(ownerId: string): Promise<{ credit: DreamCredit | null; monthly: DreamMonth | null }> {
  if (await isUnlimited(ownerId)) return { credit: null, monthly: null };
  const [runs, total] = await Promise.all([paidRuns(ownerId), creditFor(ownerId)]);
  const { state, left, endsAt, unused } = leftOf(total, runs);
  const monthly = await monthOf(ownerId, runs);
  return { credit: monthly && state !== "open" ? null : { state, left, total, ends_at: endsAt.toISOString(), ...(unused && { unused }) }, monthly };
}

/** An account's credit and month, and what each of its dreams took from them, newest first. */
export async function spendingOf(ownerId: string): Promise<DreamSpending> {
  const { credit, monthly } = await allowanceOf(ownerId);
  if (!credit && !monthly) return { credit, monthly, introduce: null, dreams: [] };
  const { data, error } = await db().select("id, status, cost, started_at, free, monthly_documents, vaults(name)").or(PAID).eq("owner_id", ownerId).order("started_at", { ascending: false }).limit(LISTED);
  if (error) throw error;
  const { rate } = dreamPrice();
  const rows = data as unknown as (Pick<PaidRun, "id" | "status" | "started_at" | "cost" | "free" | "monthly_documents"> & { vaults: { name: string } | null })[];
  // Whoever has a plan knows of dreams.
  const told = monthly !== null || credit?.state !== "open" || rows.length > 0 || !(await awaitsDreamIntro(ownerId));
  return { credit, monthly, introduce: told ? null : await vaultsToRead(ownerId), dreams: rows.map(({ id, status, cost, started_at, free, monthly_documents, vaults }) => ({ id, vault: vaults?.name ?? null, started_at, status, charged: free ? (cost ?? 0) * rate : 0, documents: monthly_documents })) };
}

/** The vaults an account owns with something in them for a dream to read. */
async function vaultsToRead(ownerId: string): Promise<string[]> {
  const vaults = await listVaultsForUser(ownerId);
  const found = await Promise.all(vaults.map((v) => hasFilesToDream(v.id)));
  return vaults.filter((_, i) => found[i]).map((v) => v.id);
}

/** What a run may spend. `most`: in dollars, and `documents`: how many it may read. Null where there is no limit. */
export interface RunAllowed {
  from: PaidFrom;
  most: number | null;
  documents: number | null;
}
/** `until`: when the month's amount is there again. */
export type RunRefused = { refused: Exclude<RunRefusal, "other_run_going" | "month_used"> } | { refused: "month_used"; until: string } | { refused: "other_run_going"; vaultId: string };

/** May this account start a dream, and what may it spend? The month's documents go first, and then what is left of a credit. */
export async function mayRun(ownerId: string): Promise<RunAllowed | RunRefused> {
  if (await isUnlimited(ownerId)) return { from: null, most: null, documents: null };
  const [runs, credit] = await Promise.all([paidRuns(ownerId), creditFor(ownerId)]);
  const left = leftOf(credit, runs);
  const month = await monthOf(ownerId, runs);
  const onMonth = month !== null && month.left > 0;
  if (!onMonth && left.state !== "open") return month ? { refused: "month_used", until: month.renews_at } : { refused: left.state === "used" ? "credit_used" : "credit_over" };
  // It may spend all that is left, so nothing is left for another until it ends.
  const going = runs.find(isGoing);
  if (going) return { refused: "other_run_going", vaultId: going.vault_id! };
  // Counted by the document, but one run still costs us no more than any other may.
  if (onMonth) return { from: "month", most: (await mostForRun()) || null, documents: month.left };
  const most = Math.min(left.most, await leftToday());
  return most < SMALLEST_RUN ? { refused: "too_many_today" } : { from: "credit", most, documents: null };
}

/** What the runs on a credit may still cost us today, over all accounts. One that is not over, or whose cost nobody knows, counts as the most it can be. */
async function leftToday(): Promise<number> {
  const { daily } = dreamPrice();
  if (daily === Infinity) return daily;
  const run = await mostForRun();
  const { data, error } = await db().select("status, cost").eq("free", true).gt("started_at", new Date(Date.now() - DAY_MS).toISOString());
  if (error) throw error;
  const counted = ({ status, cost }: Pick<CreditRun, "status" | "cost">) => (status === "running" ? run : (cost ?? (status === "failed" ? 0 : run)));
  return (data as Pick<CreditRun, "status" | "cost">[]).reduce((left, r) => left - counted(r), daily);
}

/** Did another of the account's runs begin just before this one, on the same credit or month? Asked once this one is noted, so of two at the same time one hears of the other. */
export async function isSecondRun(ownerId: string, runId: string): Promise<boolean> {
  return (await paidRuns(ownerId)).find(isGoing)?.id !== runId;
}

/** Note that a run began. Two calls that start the same one note it once. */
export async function noteRun(id: string, vault: { id: string; owner_id: string }, from: PaidFrom): Promise<void> {
  const { error } = await db().upsert({ id, vault_id: vault.id, owner_id: vault.owner_id, free: from === "credit", monthly_documents: from === "month" ? 0 : null }, { onConflict: "id", ignoreDuplicates: true });
  if (error) throw error;
}

/** Does a run count for its owner's month? */
export async function isMonthly(id: string): Promise<boolean> {
  const { data, error } = await db().select("id").eq("id", id).not("monthly_documents", "is", null);
  if (error) throw error;
  return data.length > 0;
}

/** Note how many documents a run counts of its owner's month. Never fewer than was noted: saving it again finds them off the list. */
export async function noteDocuments(id: string, documents: number): Promise<void> {
  const { error } = await db().update({ monthly_documents: documents }).eq("id", id).lt("monthly_documents", documents);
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
