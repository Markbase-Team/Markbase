import { randomBytes, randomUUID } from "node:crypto";
import { posix } from "node:path";
import { supabase } from "@markbase/server/supabase";
import { sendNudges } from "@markbase/server/nudges";
import { secretsMatch } from "@markbase/server/secrets";
import { logFailure } from "@markbase/shared/failure";
import { DREAM_FOLDER, filledWithout, getMarkdown, type DreamStatus } from "@markbase/shared/docs";
import { linesOf } from "@markbase/shared/docs/markdown";
import { readDocCrdt } from "./doc-crdt";
import { applyFindings, dropConflictsFor, retrySkippedConflicts } from "./conflicts";
import { doneWithChanges, forgetOwnChanges, documentsOnList, hasChanges, keepChanges, leaveForNext, leftOfChanges, takeAtMost, takeChanges } from "./dream-changes";
import { deleteDreamPage, documentsToDream, dreamFiles, movedOutOfKnowledge, movedPage, saveDreamPage, textsKept } from "./dream-files";
import { filledPages, saveFilled } from "./dream-templates";
import { memoryWithout } from "./dream-memory";
import { writeIndex } from "./dream-index";
import { addToRun, endRun, isMonthly, isSecondRun, mayRun, newRunNotes, noteCost, noteDocuments, noteRun, type RunNotes, type RunRefused } from "./dream-runs";
import { isUuid } from "./dream-source";
import { listVaultPeople } from "./vault-team";
import { getVault, type VaultRow } from "./vaults";
import { markdream, markdreamConfigured, MarkdreamError, type MarkdreamAgentResult, type MarkdreamMemory, type MarkdreamPage, type MarkdreamResult, type MarkdreamRun } from "./markdream";

// A vault's dream, from Markbase's side.
//
// A run takes minutes to hours, so it is two steps, each short enough for one
// request. startDream starts it, with a key that reads this vault until the
// run ends (dream-source.ts answers it) and what the last run gave to remember.
// checkDream asks how the run is going and, once it has ended, acts on the
// places it found two documents disagree (conflicts.ts), saves its pages as
// the vault's dream files and keeps what it gives to remember.
// Both can be called again after a failure: nothing is lost or made twice.
//
// A vault's owner can also do a run themselves, with markdream on their own
// computer: startOwnDream hands them the key, and saveOwnDream takes what
// their run found, saved the same way.

const db = () => supabase.schema("docs");

/** Why a run did not start. `nothing_new`: nothing changed since the last one, so its owner's month is not spent on it. */
export type StartRefused = { refused: "nothing_to_read" | "nothing_new" | Exclude<RunRefused["refused"], "month_used"> } | { refused: "month_used"; until: string };

/** Documents asked about at a time. */
const CHUNK = 50;
/** How long a call may save a run's results before another may take over: longer than a request can run. */
const SAVING_MS = 10 * 60_000;

/** `dreams.agent` while the run in progress is done by its owner, and not by the service. */
const OWN = "markdream";
/** How long a run its owner does may take. A computer that was closed never says that its run is over. */
const OWN_RUN_MS = 24 * 60 * 60_000;
/** The most calls saveEndedDreams makes to save one run, each of which saves a part. The next time goes on from there. */
const CALLS_FOR_ONE = 25;
/** What the request that a stop cuts off may cost, in dollars. Markdream does not hear what it did cost. */
const CUT_OFF_REQUEST = 0.16;

/** Why an agent's run is over with documents left, as a person reads it. */
const ENDED = {
  limit: "The run reached its spending limit. The next run goes on from there.",
  model: "The model stopped answering. The next run goes on from there.",
};

interface DreamRow {
  vault_id: string;
  run_id: string | null;
  read_key: string | null;
  agent: string | null;
  memory: MarkdreamMemory | null;
  error: string | null;
  started_at: string | null;
  finished_at: string | null;
  /** Whose night it dreams by itself in (auto-dream.ts). Null: it does not. */
  auto_zone: string | null;
}

async function dreamOf(vaultId: string): Promise<DreamRow | null> {
  const { data, error } = await db().from("dreams").select("*").eq("vault_id", vaultId).maybeSingle();
  if (error) throw error;
  return data as DreamRow | null;
}

/** What Postgres answers to a time zone it does not know. */
const NO_SUCH_ZONE = "22023";

/** Does this vault dream by itself? */
export async function isAutomatic(vaultId: string): Promise<boolean> {
  return (await dreamOf(vaultId))?.auto_zone != null;
}

/** Have a vault dream by itself in the night of this time zone, or no more (null). False: there is no such zone. */
export async function setAutomatic(vaultId: string, zone: string | null): Promise<boolean> {
  const { error } = await db().from("dreams").upsert({ vault_id: vaultId, auto_zone: zone }, { onConflict: "vault_id" });
  if (error && error.code !== NO_SUCH_ZONE) throw error;
  return !error;
}

/** The documents a run knew of. */
const documentsIn = (memory: MarkdreamMemory | null | undefined) => (memory ? [...Object.keys(memory.dream.docs), ...Object.keys(memory.dream.pending ?? {})] : []);

/** Of these documents, the ones a person has since moved out of Knowledge: what the dream quoted from them must go. */
async function madePrivate(vaultId: string, docIds: readonly string[]): Promise<string[]> {
  const ids = [...new Set(docIds)];
  const out: string[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) out.push(...(await movedOutOfKnowledge(vaultId, ids.slice(i, i + CHUNK))));
  return out;
}

/**
 * The key the next run reads the vault with. Two calls that start a dream at
 * the same time get the same one, whichever of them starts the run.
 */
async function readKey(vaultId: string): Promise<string> {
  const { error } = await db().from("dreams").update({ read_key: randomBytes(32).toString("base64url") }).eq("vault_id", vaultId).is("read_key", null);
  if (error) throw error;
  return `${vaultId}.${(await dreamOf(vaultId))!.read_key}`;
}

/** The vault a run's key reads, or null when it reads none (any more). */
export async function vaultOfReadKey(key: string): Promise<string | null> {
  const [vaultId, secret] = key.split(".");
  if (!isUuid(vaultId) || !secret) return null;
  const known = (await dreamOf(vaultId))?.read_key;
  return known && secretsMatch(secret, known) ? vaultId : null;
}

/**
 * Start a run for a vault. `url` is where this instance answers the run's
 * reads. A run in progress is left to go on (`already`).
 */
export async function startDream(vault: VaultRow, url: string): Promise<{ run: string; already: boolean } | StartRefused> {
  const made = await db().from("dreams").upsert({ vault_id: vault.id }, { onConflict: "vault_id", ignoreDuplicates: true });
  if (made.error) throw made.error;
  const dream = (await dreamOf(vault.id))!;
  if (dream.run_id) return { run: dream.run_id, already: true };
  const known = documentsIn(dream.memory);
  if (known.length === 0 && !dream.started_at && !(await documentsToDream(vault.id)).some((d) => d.content.trim())) return { refused: "nothing_to_read" };
  let allowed = await mayRun(vault.owner_id);
  if ("vaultId" in allowed) {
    // It may be over, and nobody has asked since.
    await checkDream(allowed.vaultId);
    allowed = await mayRun(vault.owner_id);
  }
  if ("refused" in allowed) return allowed.refused === "month_used" ? allowed : { refused: allowed.refused };
  if (allowed.from === "month" && !(await hasChanges(vault.id))) return { refused: "nothing_new" };
  await prepare(vault.id, known);
  if (allowed.documents !== null) await takeAtMost(vault.id, allowed.documents);
  let runId: string;
  try {
    runId = (await markdream.start(vault.id, { url, key: await readKey(vault.id) }, dream.memory, allowed.most)).id;
  } catch (e) {
    // A run started by a call that ended before it could say so: take it up.
    if (!(e instanceof MarkdreamError) || !e.runId) throw e;
    runId = e.runId;
    await keepChanges(vault.id);
  }
  const { error } = await db().from("dreams").update({ run_id: runId, agent: null, error: null, saving_at: null, started_at: new Date().toISOString() }).eq("vault_id", vault.id);
  if (error) throw error;
  await noteRun(runId, vault, allowed.from);
  if (allowed.from !== null && (await isSecondRun(vault.owner_id, runId)) && (await stopDream(vault.id, runId, 0))) {
    await keepChanges(vault.id);
    return { refused: "other_run_going" };
  }
  return { run: runId, already: false };
}

/** What is done before a run begins: what may not be read any more goes, and the list of changes is this run's. */
async function prepare(vaultId: string, known: readonly string[]): Promise<void> {
  const hidden = await madePrivate(vaultId, known);
  if (hidden.length > 0) await dropConflictsFor(vaultId, hidden);
  await retrySkippedConflicts(vaultId);
  await takeChanges(vaultId);
}

/**
 * Start a run that the vault's owner does on their own computer, with a model
 * they pay for: so it is not counted as a free one. `key` reads the vault, and
 * hands in the result, until the run ends.
 */
export async function startOwnDream(vault: VaultRow): Promise<{ run: string; key: string } | { going: string } | { refused: "nothing_to_read" }> {
  const made = await db().from("dreams").upsert({ vault_id: vault.id }, { onConflict: "vault_id", ignoreDuplicates: true });
  if (made.error) throw made.error;
  // One that was left over a day ago ends here, and so does one whose result waits.
  if ((await dreamOf(vault.id))!.run_id) await checkDream(vault.id);
  const dream = (await dreamOf(vault.id))!;
  if (dream.run_id) return { going: dream.run_id };
  const known = documentsIn(dream.memory);
  if (known.length === 0 && !dream.started_at && !(await documentsToDream(vault.id)).some((d) => d.content.trim())) return { refused: "nothing_to_read" };
  const run = randomUUID();
  const { data, error } = await db().from("dreams").update({ run_id: run, agent: OWN, error: null, saving_at: null, started_at: new Date().toISOString() }).eq("vault_id", vault.id).is("run_id", null).select("vault_id");
  if (error) throw error;
  if (data.length === 0) return { going: (await dreamOf(vault.id))!.run_id ?? run };
  try {
    await prepare(vault.id, known);
    const key = await readKey(vault.id);
    await noteRun(run, vault, null);
    return { run, key };
  } catch (e) {
    await db().from("dreams").update({ run_id: null, read_key: null, started_at: dream.started_at }).eq("vault_id", vault.id).eq("run_id", run);
    throw e;
  }
}

/** Is the run in progress one its owner does? */
const isOwn = (dream: DreamRow) => dream.agent === OWN;

/**
 * Stop a run that is going. False when there is nothing to stop: it is not
 * the vault's run in progress, or it has ended and what it found is being
 * saved. What it had not finished is on the next run's list. `cost`: what it
 * cost, when that is known better than Markdream does.
 */
export async function stopDream(vaultId: string, runId: string, cost?: number): Promise<boolean> {
  const dream = await dreamOf(vaultId);
  if (dream?.run_id !== runId) return false;
  const run = isOwn(dream) ? null : await runOf(vaultId, runId);
  if (!isOwn(dream) && run?.status !== "queued" && run?.status !== "running") return false;
  const claim = await claimSaving(vaultId, runId);
  if (!claim) return false;
  try {
    // The owner's own run hears of it when its key stops working.
    if (!isOwn(dream)) await markdream.drop(vaultId, runId);
    if (cost === undefined && run?.progress) await countStopped(vaultId, runId, run.progress);
    const spent = run?.cost != null && run.status === "running" ? run.cost + CUT_OFF_REQUEST : run?.cost;
    await endRun(runId, { status: "stopped", error: null, cost: cost ?? spent ?? undefined });
    const { error } = await db().from("dreams").update({ run_id: null, read_key: null, error: null, finished_at: new Date().toISOString() }).eq("vault_id", vaultId).eq("run_id", runId);
    if (error) throw error;
  } finally {
    await letGo(vaultId, claim);
  }
  return true;
}

/**
 * What a run that is stopped counts of its owner's month: the documents it was
 * through with. Its progress is over its whole list, so what else is on the
 * list is taken to be done first: we would rather count too few.
 */
async function countStopped(vaultId: string, runId: string, progress: NonNullable<MarkdreamRun["progress"]>): Promise<void> {
  if (!(await isMonthly(runId))) return;
  const documents = (await documentsOnList(vaultId)).length;
  // The later stages of the fixed steps come after everything was read.
  const read = progress.stage === "dream" ? progress.done - Math.max(0, progress.total - documents) : documents;
  await noteDocuments(runId, Math.min(documents, read));
}

/** Count what a run read of its owner's month: the documents on its list that it is through with. The fixed steps do not say which, only how many. */
async function countRead(vaultId: string, runId: string, { result, counts }: EndedRun): Promise<void> {
  if (!result || !(await isMonthly(runId))) return;
  const done = "done" in result ? new Set(result.done) : null;
  await noteDocuments(runId, done ? (await documentsOnList(vaultId)).filter((id) => done.has(id)).length : (counts?.read ?? 0));
}

/** Before a vault is deleted: a run of its dream that is going stops, and what it cost is noted, which nobody could ask for later. */
export async function endDreamOf(vaultId: string): Promise<void> {
  const dream = await dreamOf(vaultId);
  if (!dream?.run_id || (await stopDream(vaultId, dream.run_id)) || isOwn(dream)) return;
  // It has ended, and what it found is not saved yet.
  const run = await runOf(vaultId, dream.run_id);
  if (!run) return;
  await noteCost(run.id, run.cost);
  await markdream.drop(vaultId, run.id);
}

/**
 * A line the check adds above others: what another document says of the same
 * thing, or that nobody has accepted it yet. The next check adds it again. In
 * both of Markdream's wordings, "Out of date: …" and "The line below is out of
 * date: …".
 */
const CHECK_NOTE = /^\s*(?:[-*]\s)?\s*(?:the line below (?:is )?)?(?:disputed, ask a person|out of date|changes on \d{4}-\d{2}-\d{2}|not accepted yet): /i;

/** A note as the dream remembers it (`marks`). */
const noteKey = (line: string) => line.trim().replace(/\s+/g, " ");

/** A page's text without what these documents said, or null when nothing else was on it. Every line of a page cites its document, but a note may tell what one said without citing it: all go but the ones in `fresh`, which a check wrote that did not read these documents. */
export function withoutDocuments(body: string, docIds: readonly string[], fresh: ReadonlySet<string> = new Set()): string | null {
  if (docIds.length === 0) return body;
  const lines = linesOf(body);
  const left = lines.filter((line) => !docIds.some((id) => line.includes(`](${id})`)) && (!CHECK_NOTE.test(line) || fresh.has(noteKey(line))));
  if (left.length === lines.length) return body;
  return left.some((line) => line.trim() && !/^#{1,6}\s/.test(line)) ? left.join("\n") : null;
}

/**
 * Save the pages a run changed, each to its own file, without what the
 * documents in `leaveOut` said (`fresh`: see `withoutDocuments`). Says which
 * pages lost lines that way, and which had nothing else.
 */
async function savePages(vaultId: string, pages: readonly MarkdreamPage[], leaveOut: readonly string[], fresh: ReadonlySet<string>): Promise<{ rewritten: string[]; gone: string[] }> {
  const files = await dreamFiles(vaultId);
  const filled = leaveOut.length > 0 ? await filledPages(vaultId) : new Set<string>();
  /** A file with a shape of its own keeps it. */
  const without = (id: string, text: string, kept: ReadonlySet<string> | undefined) => (filled.has(id) ? filledWithout(text, leaveOut) : withoutDocuments(text, leaveOut, kept));
  const [rewritten, gone]: [string[], string[]] = [[], []];
  const save = async (id: string, title: string, path: string, text: string, base: string | undefined) => {
    const content = without(id, text, fresh);
    if (content === null) {
      gone.push(id);
      await deleteDreamPage(vaultId, id);
      return;
    }
    if (content !== text) rewritten.push(id);
    await saveDreamPage(vaultId, {
      id,
      title,
      content,
      path,
      ...(base === undefined ? {} : { base }),
      // A person who edited the page during the run may have kept lines the run took out.
      clean: (now, old) => without(id, now, old ? undefined : fresh),
    });
  };
  for (const page of pages) {
    const file = files.get(page.id);
    const path = posix.join(file ? posix.dirname(file.path ?? "") : DREAM_FOLDER, `${page.slug}.md`);
    if (page.status === "live") await save(page.id, page.title, path, page.text, page.base);
    else if (page.into && file) await saveDreamPage(vaultId, { id: page.id, title: page.title, content: movedPage(page.into.slug), path });
    // Put away, or it held only what may not be read any more.
    else await deleteDreamPage(vaultId, page.id);
  }
  // A page the run left as it was may quote a document that was made private since.
  const changed = new Set(pages.map((p) => p.id));
  if (leaveOut.length > 0) {
    for (const [id, file] of files) {
      if (changed.has(id) || file.deleted_at) continue;
      const [text, ...kept] = await textsKept(file);
      if (without(id, text, fresh) !== text || kept.some((t) => without(id, t, undefined) !== t)) await save(id, file.title, file.path ?? posix.join(DREAM_FOLDER, `${file.title}.md`), text, text);
    }
  }
  return { rewritten, gone };
}

/** Take the saving of a run that ended, so two open windows do not both save it. Null: another call has it. */
async function claimSaving(vaultId: string, runId: string): Promise<string | null> {
  const now = new Date();
  const stale = new Date(now.getTime() - SAVING_MS).toISOString();
  const { data, error } = await db().from("dreams").update({ saving_at: now.toISOString() }).eq("vault_id", vaultId).eq("run_id", runId).or(`saving_at.is.null,saving_at.lt.${stale}`).select("vault_id");
  if (error) throw error;
  return data.length ? now.toISOString() : null;
}

/** Let another call take the saving. When this fails, one may once it is stale. */
async function letGo(vaultId: string, claim: string): Promise<void> {
  await db().from("dreams").update({ saving_at: null }).eq("vault_id", vaultId).eq("saving_at", claim);
}

/** The run, or null when Markdream does not have it any more. */
async function runOf(vaultId: string, id: string): Promise<MarkdreamRun | null> {
  try {
    return await markdream.run(vaultId, id);
  } catch (e) {
    if (e instanceof MarkdreamError && e.status === 404) return null;
    throw e;
  }
}

/** The documents that these texts of pages cite. */
const citedIn = (texts: readonly string[]) => texts.flatMap((text) => [...text.matchAll(/\]\(([0-9a-f-]{36})\)/g)].map((m) => m[1]).filter(isUuid));

/** Save what a run found. Null when there is more to do: call again. Otherwise, what to remember. An agent gives nothing to remember, so what an earlier run gave stays. What it did is added to `notes`. */
async function saveResult(dream: DreamRow, result: MarkdreamResult | MarkdreamAgentResult, notes: RunNotes): Promise<{ memory: MarkdreamMemory | null } | null> {
  if (!(await applyFindings(dream.vault_id, result, notes))) return null;
  // A run takes a while: a document it read may have been made private since. One
  // made private before it is not in its pages, but a person's edit may have kept its words.
  const agent = "done" in result;
  const knew = agent ? citedIn([...result.pages.flatMap((p) => (p.status === "live" ? [p.text] : [])), ...(result.filled ?? []).map((f) => f.text), ...(await Promise.all([...(await dreamFiles(dream.vault_id)).values()].map(textsKept))).flat()]) : documentsIn(result.memory);
  const leaveOut = await madePrivate(dream.vault_id, [...knew, ...documentsIn(dream.memory)]);
  if (leaveOut.length > 0) await dropConflictsFor(dream.vault_id, leaveOut);
  const read = new Set(knew);
  const left = agent ? await leftOfChanges(dream.vault_id, new Set(result.done)) : result.failed.map((f) => f.id).filter(isUuid);
  const edited = await doneWithChanges(dream.vault_id, left);
  const { rewritten, gone } = await savePages(dream.vault_id, result.pages, leaveOut, new Set(agent || leaveOut.some((id) => read.has(id)) ? [] : result.memory.dream.marks));
  if (agent) {
    const filled = await saveFilled(dream.vault_id, result, leaveOut);
    await leaveForNext(dream.vault_id, filled.left);
    notes.filled = filled.pages;
  }
  await forgetOwnChanges(dream.vault_id, edited);
  // The findings and pages are saved, and stand without the page that sums them up.
  try {
    await writeIndex(dream.vault_id, agent && result.start ? await startWithout(dream.vault_id, result.start, leaveOut, rewritten) : undefined, agent ? result.missing : undefined);
  } catch (e) {
    logFailure("writing the index", e);
  }
  const memory = agent ? dream.memory : result.memory;
  return { memory: memory && memoryWithout(memory, leaveOut, rewritten, gone) };
}

/** Where to look for what, without what these documents said: a topic may have been called after it. */
async function startWithout(vaultId: string, lines: readonly string[], docIds: readonly string[], rewritten: readonly string[]): Promise<string[]> {
  if (docIds.length === 0) return [...lines];
  const files = await dreamFiles(vaultId);
  const names = rewritten.flatMap((id) => files.get(id)?.path ?? []).map((path) => posix.basename(path, ".md"));
  const live = new Set([...files.values()].flatMap((f) => (f.deleted_at ? [] : [posix.basename(f.path ?? "", ".md")])));
  const pagesIn = (line: string) => [...line.matchAll(/\[\[([^\]|]+)/g)].map((m) => m[1]);
  return lines.filter((line) => !docIds.some((id) => line.includes(`](${id})`)) && pagesIn(line).every((slug) => live.has(slug) && !names.includes(slug)));
}

/** How a vault's dream is going. A run that has ended is saved first, over as many calls as it takes. */
export async function checkDream(vaultId: string): Promise<DreamStatus> {
  const dream = await dreamOf(vaultId);
  if (!dream || (!dream.run_id && !dream.started_at)) return { state: "never" };
  if (!dream.run_id) return { state: "idle", finishedAt: dream.finished_at, error: dream.error };
  if (isOwn(dream)) {
    if (Date.now() - new Date(dream.started_at!).getTime() > OWN_RUN_MS) await saveRun(dream, dream.run_id, { error: "The computer that did the last run never finished it. Run it again.", result: null, counts: null, cost: null });
    return statusOf((await dreamOf(vaultId))!);
  }
  const run = await runOf(vaultId, dream.run_id);
  if (run?.status === "queued" || run?.status === "running") {
    await noteCost(run.id, run.cost);
    return statusOf(dream, run);
  }
  if (!(await saveRun(dream, dream.run_id, run))) return statusOf(dream, run);
  // Markdream lets go of what is left on its own after a while.
  if (run) await markdream.drop(vaultId, run.id).catch((e) => logFailure(`checkDream: the result of run ${run.id} is left over`, e, "upstream"));
  return statusOf((await dreamOf(vaultId))!);
}

/**
 * Save every run that has ended and that nobody asked about: Markdream says
 * when a run is over, but this instance may have been down just then. Called
 * on a schedule. Goes on with the next vault when one fails, and starts on no
 * other once `until` has passed.
 */
export async function saveEndedDreams(until: number): Promise<{ saved: number; going: number; failed: number }> {
  const { data, error } = await db().from("dreams").select("*").not("run_id", "is", null).order("started_at");
  if (error) throw error;
  const counts = { saved: 0, going: 0, failed: 0 };
  for (const dream of data as DreamRow[]) {
    if (Date.now() > until) break;
    if (!isOwn(dream) && !markdreamConfigured()) continue;
    try {
      counts[(await saveEnded(dream, until)) ? "saved" : "going"]++;
    } catch (e) {
      counts.failed++;
      logFailure(`saveEndedDreams: run ${dream.run_id} is not saved yet`, e, "upstream");
    }
  }
  return counts;
}

/** Save this run if it has ended. False when it goes on, or there is more to save. */
async function saveEnded(dream: DreamRow, until: number): Promise<boolean> {
  const isSaved = async () => (await checkDream(dream.vault_id)).state !== "running";
  if (await isSaved()) return true;
  const status = isOwn(dream) ? "running" : (await runOf(dream.vault_id, dream.run_id!))?.status;
  if (status === "queued" || status === "running") return false;
  for (let call = 1; call < CALLS_FOR_ONE && Date.now() < until; call++) if (await isSaved()) return true;
  return false;
}

/** What the app is told of a dream that has run. */
const statusOf = (dream: DreamRow, run: MarkdreamRun | null = null): DreamStatus =>
  dream.run_id ? { state: "running", startedAt: dream.started_at, waiting: run?.status === "queued", progress: run?.progress ?? null } : { state: "idle", finishedAt: dream.finished_at, error: dream.error };

/**
 * Save what a run that its owner did found. False when there is more to do:
 * call again with the same. Null when it is not the run in progress.
 */
export async function saveOwnDream(vaultId: string, runId: string, ended: OwnRunEnd): Promise<boolean | null> {
  const dream = await dreamOf(vaultId);
  if (!dream || dream.run_id !== runId || !isOwn(dream)) return null;
  const { result, error, cost } = ended;
  return saveRun(dream, runId, { result, error, cost, counts: result && { read: result.read ?? result.done.length } });
}

/** What the owner's own run ended with. No result: `error` says why, for a person. */
export interface OwnRunEnd {
  result: MarkdreamAgentResult | null;
  error: string | null;
  cost: number | null;
}

/** A run that has ended, whoever did it. */
type EndedRun = Pick<MarkdreamRun, "result" | "error" | "cost"> & { counts: { read: number } | null };

/** Save what a run found, and end it. False when there is more to do, or another call is at it. */
async function saveRun(dream: DreamRow, runId: string, run: EndedRun | null): Promise<boolean> {
  const vaultId = dream.vault_id;
  const claim = await claimSaving(vaultId, runId);
  if (!claim) return false;
  try {
    if (run) await countRead(vaultId, runId, run);
    const notes = newRunNotes();
    let saved: { memory: MarkdreamMemory | null } | null;
    try {
      saved = run?.result ? await saveResult(dream, run.result, notes) : { memory: dream.memory };
    } finally {
      await addToRun(runId, notes);
    }
    if (!saved) return false;
    const failed = run?.result?.failed.length ?? 0;
    const endedBy = run?.result?.endedBy ?? null;
    // It did nothing with its list, or the model stopped answering partway: what is left of it is still new, so a vault that dreams by itself goes on with it.
    if (!run?.result || endedBy === "model") await keepChanges(vaultId);
    // A run with no result and no reason was over so long ago that Markdream let go of it.
    const reason = run?.error ?? (endedBy ? ENDED[endedBy] : failed ? `${failed} ${failed === 1 ? "document" : "documents"} could not be read. The next run tries again.` : run?.result ? null : "What the last run found was not saved in time. Run it again.");
    await endRun(runId, {
      status: run?.result ? "completed" : "failed",
      error: reason,
      ended_by: endedBy,
      documents_read: run?.counts?.read ?? 0,
      cost: run?.cost ?? undefined,
      changed_pages: [...(run?.result?.pages ?? []).map(({ id, status }) => ({ id, status })), ...(notes.filled ?? []).map((id) => ({ id, status: "live" as const }))],
      failed_documents: run?.result?.failed ?? [],
    });
    const { error } = await db().from("dreams").update({ run_id: null, read_key: null, memory: saved.memory, error: reason, finished_at: new Date().toISOString() }).eq("vault_id", vaultId).eq("run_id", runId);
    if (error) throw error;
  } finally {
    await letGo(vaultId, claim);
  }
  // The computers that keep this vault in a folder have files to fetch.
  const people = [(await getVault(vaultId))?.owner_id ?? "", ...(await listVaultPeople(vaultId))];
  for (const kind of ["content", "structure"] as const) await sendNudges(people, kind);
  return true;
}
