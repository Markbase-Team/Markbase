import { randomBytes } from "node:crypto";
import { posix } from "node:path";
import { supabase } from "@markbase/server/supabase";
import { sendNudges } from "@markbase/server/nudges";
import { secretsMatch } from "@markbase/server/secrets";
import { logFailure } from "@markbase/shared/failure";
import { DREAM_FOLDER, getMarkdown, type DreamStatus } from "@markbase/shared/docs";
import { linesOf } from "@markbase/shared/docs/markdown";
import { readDocCrdt } from "./doc-crdt";
import { applyFindings, dropConflictsFor, retrySkippedConflicts } from "./conflicts";
import { doneWithChanges, forgetOwnChanges, keepChanges, leftOfChanges, takeChanges } from "./dream-changes";
import { deleteDreamPage, documentsToDream, dreamFiles, movedOutOfKnowledge, movedPage, saveDreamPage } from "./dream-files";
import { memoryWithout } from "./dream-memory";
import { addToRun, endRun, mayRun, newRunNotes, noteRun, type RunNotes, type RunRefusal } from "./dream-runs";
import { isUuid } from "./dream-source";
import { listVaultPeople } from "./vault-team";
import { getVault, type VaultRow } from "./vaults";
import { markdream, MarkdreamError, type MarkdreamAgentResult, type MarkdreamMemory, type MarkdreamPage, type MarkdreamResult, type MarkdreamRun } from "./markdream";

// A vault's dream, from Markbase's side.
//
// A run takes minutes to hours, so it is two steps, each short enough for one
// request. startDream starts it, with a key that reads this vault until the
// run ends (dream-source.ts answers it) and what the last run gave to remember.
// checkDream asks how the run is going and, once it has ended, acts on the
// places it found two documents disagree (conflicts.ts), saves its pages as
// the vault's dream files and keeps what it gives to remember.
// Both can be called again after a failure: nothing is lost or made twice.

const db = () => supabase.schema("docs");

/** Documents asked about at a time. */
const CHUNK = 50;
/** How long a call may save a run's results before another may take over: longer than a request can run. */
const SAVING_MS = 10 * 60_000;

/** Why an agent's run is over with documents left, as a person reads it. */
const ENDED = {
  limit: "The run reached its spending limit. The next run goes on from there.",
  model: "The model stopped answering. The next run goes on from there.",
};

interface DreamRow {
  vault_id: string;
  run_id: string | null;
  read_key: string | null;
  memory: MarkdreamMemory | null;
  error: string | null;
  started_at: string | null;
  finished_at: string | null;
}

async function dreamOf(vaultId: string): Promise<DreamRow | null> {
  const { data, error } = await db().from("dreams").select("*").eq("vault_id", vaultId).maybeSingle();
  if (error) throw error;
  return data as DreamRow | null;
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
export async function startDream(vault: VaultRow, url: string): Promise<{ run: string; already: boolean } | { refused: "nothing_to_read" | RunRefusal }> {
  const made = await db().from("dreams").upsert({ vault_id: vault.id }, { onConflict: "vault_id", ignoreDuplicates: true });
  if (made.error) throw made.error;
  const dream = (await dreamOf(vault.id))!;
  if (dream.run_id) return { run: dream.run_id, already: true };
  const known = documentsIn(dream.memory);
  const toRead = async () => (await documentsToDream(vault.id)).filter((d) => d.content.trim()).length;
  if (known.length === 0 && !dream.started_at && (await toRead()) === 0) return { refused: "nothing_to_read" };
  const allowed = await mayRun(vault.owner_id, toRead);
  if ("refused" in allowed) return allowed;
  const hidden = await madePrivate(vault.id, known);
  if (hidden.length > 0) await dropConflictsFor(vault.id, hidden);
  await retrySkippedConflicts(vault.id);
  await takeChanges(vault.id);
  let runId: string;
  try {
    runId = (await markdream.start(vault.id, { url, key: await readKey(vault.id) }, dream.memory)).id;
  } catch (e) {
    // A run started by a call that ended before it could say so: take it up.
    if (!(e instanceof MarkdreamError) || !e.runId) throw e;
    runId = e.runId;
    await keepChanges(vault.id);
  }
  const { error } = await db().from("dreams").update({ run_id: runId, error: null, saving_at: null, started_at: new Date().toISOString() }).eq("vault_id", vault.id);
  if (error) throw error;
  await noteRun(runId, vault, allowed.free);
  return { run: runId, already: false };
}

/**
 * Stop a run that is going. False when there is nothing to stop: it is not
 * the vault's run in progress, or it has ended and what it found is being
 * saved. What it had not finished is on the next run's list.
 */
export async function stopDream(vaultId: string, runId: string): Promise<boolean> {
  if ((await dreamOf(vaultId))?.run_id !== runId) return false;
  const status = (await runOf(vaultId, runId))?.status;
  if (status !== "queued" && status !== "running") return false;
  const claim = await claimSaving(vaultId, runId);
  if (!claim) return false;
  try {
    await markdream.drop(vaultId, runId);
    await endRun(runId, { status: "stopped", error: null });
    const { error } = await db().from("dreams").update({ run_id: null, read_key: null, error: null, finished_at: new Date().toISOString() }).eq("vault_id", vaultId).eq("run_id", runId);
    if (error) throw error;
  } finally {
    await letGo(vaultId, claim);
  }
  return true;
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
  const [rewritten, gone]: [string[], string[]] = [[], []];
  const save = async (id: string, title: string, path: string, text: string, base: string | undefined) => {
    const content = withoutDocuments(text, leaveOut, fresh);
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
      clean: (now, old) => withoutDocuments(now, leaveOut, old ? undefined : fresh),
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
      const text = await readDocCrdt(file.id, file.content, getMarkdown);
      if (withoutDocuments(text, leaveOut, fresh) !== text) await save(id, file.title, file.path ?? posix.join(DREAM_FOLDER, `${file.title}.md`), text, text);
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
  const knew = agent ? citedIn([...result.pages.flatMap((p) => (p.status === "live" ? [p.text] : [])), ...[...(await dreamFiles(dream.vault_id)).values()].map((f) => f.content)]) : documentsIn(result.memory);
  const leaveOut = await madePrivate(dream.vault_id, [...knew, ...documentsIn(dream.memory)]);
  if (leaveOut.length > 0) await dropConflictsFor(dream.vault_id, leaveOut);
  const read = new Set(knew);
  const left = agent ? await leftOfChanges(dream.vault_id, new Set(result.done)) : result.failed.map((f) => f.id).filter(isUuid);
  const edited = await doneWithChanges(dream.vault_id, left);
  const { rewritten, gone } = await savePages(dream.vault_id, result.pages, leaveOut, new Set(agent || leaveOut.some((id) => read.has(id)) ? [] : result.memory.dream.marks));
  await forgetOwnChanges(dream.vault_id, edited);
  const memory = agent ? dream.memory : result.memory;
  return { memory: memory && memoryWithout(memory, leaveOut, rewritten, gone) };
}

/** How a vault's dream is going. A run that has ended is saved first, over as many calls as it takes. */
export async function checkDream(vaultId: string): Promise<DreamStatus> {
  const dream = await dreamOf(vaultId);
  if (!dream || (!dream.run_id && !dream.started_at)) return { state: "never" };
  if (!dream.run_id) return { state: "idle", finishedAt: dream.finished_at, error: dream.error };
  const run = await runOf(vaultId, dream.run_id);
  const running: DreamStatus = { state: "running", startedAt: dream.started_at, progress: run?.progress ?? null };
  if (run?.status === "queued" || run?.status === "running") return running;

  const claim = await claimSaving(vaultId, dream.run_id);
  if (!claim) return running;
  try {
    const notes = newRunNotes();
    let saved: { memory: MarkdreamMemory | null } | null;
    try {
      saved = run?.result ? await saveResult(dream, run.result, notes) : { memory: dream.memory };
    } finally {
      await addToRun(dream.run_id, notes);
    }
    if (!saved) return running;
    const failed = run?.result?.failed.length ?? 0;
    const endedBy = run?.result?.endedBy ?? null;
    // A run with no result and no reason was over so long ago that Markdream let go of it.
    const reason = run?.error ?? (endedBy ? ENDED[endedBy] : failed ? `${failed} ${failed === 1 ? "document" : "documents"} could not be read. The next run tries again.` : run?.result ? null : "What the last run found was not saved in time. Run it again.");
    await endRun(dream.run_id, {
      status: run?.result ? "completed" : "failed",
      error: reason,
      ended_by: endedBy,
      documents_read: run?.counts?.read ?? 0,
      cost: run?.cost ?? null,
      changed_pages: (run?.result?.pages ?? []).map(({ id, status }) => ({ id, status })),
      failed_documents: run?.result?.failed ?? [],
    });
    const { error } = await db().from("dreams").update({ run_id: null, read_key: null, memory: saved.memory, error: reason, finished_at: new Date().toISOString() }).eq("vault_id", vaultId).eq("run_id", dream.run_id);
    if (error) throw error;
  } finally {
    await letGo(vaultId, claim);
  }
  // Markdream lets go of what is left on its own after a while.
  if (run) await markdream.drop(vaultId, run.id).catch((e) => logFailure(`checkDream: the result of run ${run.id} is left over`, e, "upstream"));
  // The computers that keep this vault in a folder have files to fetch.
  const people = [(await getVault(vaultId))?.owner_id ?? "", ...(await listVaultPeople(vaultId))];
  for (const kind of ["content", "structure"] as const) await sendNudges(people, kind);
  const ended = (await dreamOf(vaultId))!;
  return { state: "idle", finishedAt: ended.finished_at, error: ended.error };
}
