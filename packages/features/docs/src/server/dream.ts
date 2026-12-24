import { posix } from "node:path";
import { supabase } from "@markbase/server/supabase";
import { sendNudges } from "@markbase/server/nudges";
import { isLocalAgentId, type LocalAgentId } from "@markbase/shared/agents";
import { acceptedMarkdown, DREAM_FOLDER, getMarkdown, type DreamStatus } from "@markbase/shared/docs";
import { linesOf } from "@markbase/shared/docs/markdown";
import { readDocCrdt } from "./doc-crdt";
import { applyCheck, dropConflictsFor, retrySkippedConflicts } from "./conflicts";
import { deleteDreamPage, documentsToDream, dreamFiles, movedOutOfKnowledge, saveDreamPage } from "./dream-files";
import { listVaultPeople } from "./vault-team";
import { getVault, type VaultRow } from "./vaults";
import { zeroth, ZerothError, type ZerothDocument, type ZerothPage } from "./zeroth";

// A vault's dream, from Markbase's side.
//
// A run takes minutes to hours, so it is two steps, each short enough for one
// request. startDream sends Zeroth what people did to the dream's files since
// the last run, then what is in the vault's Knowledge. checkDream asks how the run is
// going and, once it has ended, acts on the places it found two documents
// disagree (conflicts.ts) and saves its pages as the vault's dream files.
// Both can be called again after a failure: nothing is lost or made twice.

const db = () => supabase.schema("docs");

/** Rows of text written, and documents opened, at a time. */
const CHUNK = 50;
/** How long a call may save a run's results before another may take over: longer than a request can run. */
const SAVING_MS = 10 * 60_000;
/** Ids read at a time. */
const PAGE = 1000;

interface DreamRow {
  vault_id: string;
  project_id: string;
  run_id: string | null;
  agent: string | null;
  error: string | null;
  started_at: string | null;
  finished_at: string | null;
}

async function dreamOf(vaultId: string): Promise<DreamRow | null> {
  const { data, error } = await db().from("dreams").select("*").eq("vault_id", vaultId).maybeSingle();
  if (error) throw error;
  return data as DreamRow | null;
}

/** The vault's project in Zeroth. Null before its first dream. */
export const dreamProject = async (vaultId: string): Promise<string | null> => (await dreamOf(vaultId))?.project_id ?? null;

/** This owner's dreams that are going on one of these agents, oldest first. */
export async function dreamsRunningOn(agents: readonly LocalAgentId[], ownerId: string): Promise<{ vaultId: string; project: string; agent: LocalAgentId }[]> {
  const { data, error } = await db().from("dreams").select("vault_id, project_id, agent, vaults!inner(owner_id)").eq("vaults.owner_id", ownerId).in("agent", agents).not("run_id", "is", null).order("started_at");
  if (error) throw error;
  return (data as { vault_id: string; project_id: string; agent: LocalAgentId }[]).map((d) => ({ vaultId: d.vault_id, project: d.project_id, agent: d.agent }));
}

/** What the row names, when this build knows it. */
const agentIn = (dream: Pick<DreamRow, "agent">): LocalAgentId | null => (isLocalAgentId(dream.agent) ? dream.agent : null);

async function inChunks<T>(items: readonly T[], work: (chunk: T[]) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += CHUNK) await work(items.slice(i, i + CHUNK));
}

/** The vault's project in Zeroth, made the first time. */
async function projectOf(vault: VaultRow): Promise<DreamRow> {
  const known = await dreamOf(vault.id);
  if (known) return known;
  // The vault's id, not its name: what a person calls it is nothing Zeroth needs.
  const { id } = await zeroth.createProject(vault.id);
  const { error } = await db().from("dreams").upsert({ vault_id: vault.id, project_id: id }, { onConflict: "vault_id", ignoreDuplicates: true });
  if (error) throw error;
  return (await dreamOf(vault.id))!;
}

/**
 * What `read` says of a document whose words were left out of the last run's
 * files, because it was made private during the run. Zeroth still has them, so
 * the next run forgets the document, and reads it anew when it is back in
 * Knowledge. No document that was read is empty, so this is never a text.
 */
const LEFT_OUT = "";

/** The documents left out of the last run's files. */
async function documentsLeftOut(vaultId: string): Promise<string[]> {
  const { data, error } = await db().from("dream_texts").select("doc_id").eq("vault_id", vaultId).eq("read", LEFT_OUT);
  if (error) throw error;
  return (data as { doc_id: string }[]).map((r) => r.doc_id);
}

/** Tell Zeroth what people did to the dream's files. Returns each file's text, which the run works from. */
async function sendEdits(vaultId: string, projectId: string, leftOut: readonly string[]): Promise<Map<string, string>> {
  const texts = new Map<string, string>();
  const files = await dreamFiles(vaultId);
  for (const page of await zeroth.pages(projectId)) {
    if (page.status !== "live") continue;
    const file = files.get(page.id);
    // Every page got a file when the last run was saved. One without was deleted, or a person made it their own.
    if (!file || file.deleted_at) {
      // Or it held only what was left out. Deleted, it would never be made again; forgotten, it is made when it is needed.
      if (withoutDocuments(page.body, leftOut) === null) continue;
      await zeroth.deletePage(projectId, page.id);
      continue;
    }
    const body = await readDocCrdt(file.id, file.content, getMarkdown);
    texts.set(file.id, body);
    if (body !== page.body || file.title !== page.title) await zeroth.editPage(projectId, page.id, { title: file.title.trim().slice(0, 200) || page.title, body });
  }
  return texts;
}

/** What each document says, in the words people have accepted, with what it said when it was last read. */
async function documentsFor(vaultId: string): Promise<ZerothDocument[]> {
  const documents: ZerothDocument[] = [];
  await inChunks(await documentsToDream(vaultId), async (rows) => {
    const { data, error } = await db().from("dream_texts").select("doc_id, read").eq("vault_id", vaultId).in("doc_id", rows.map((r) => r.id));
    if (error) throw error;
    const read = new Map((data as { doc_id: string; read: string | null }[]).map((r) => [r.doc_id, r.read]));
    const found = await Promise.all(
      rows.map(async (row): Promise<ZerothDocument> => {
        const text = await readDocCrdt(row.id, row.content, acceptedMarkdown);
        const previousText = read.get(row.id);
        return { id: row.id, title: row.title.trim().slice(0, 200) || "Untitled", text, updatedAt: row.updated_at, ...(previousText && previousText !== text ? { previousText } : {}) };
      }),
    );
    documents.push(...found.filter((d) => d.text.trim()));
  });
  return documents;
}

/** Documents the dream has read that a person has since moved out of Knowledge: what it quoted from them must go. */
async function documentsMadePrivate(vaultId: string): Promise<string[]> {
  const read: string[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db().from("dream_texts").select("doc_id").eq("vault_id", vaultId).order("doc_id").range(from, from + PAGE - 1);
    if (error) throw error;
    read.push(...(data as { doc_id: string }[]).map((r) => r.doc_id));
    if (data.length < PAGE) break;
  }
  const forget: string[] = [];
  await inChunks(read, async (ids) => void forget.push(...(await movedOutOfKnowledge(vaultId, ids))));
  return forget;
}

/**
 * Start a run for a vault, on an agent of its owner's or on the server's own
 * model. False when there is nothing in Knowledge to read. A run in progress
 * is left to go on.
 */
export async function startDream(vault: VaultRow, agent: LocalAgentId | null): Promise<boolean> {
  const dream = await projectOf(vault);
  if (dream.run_id) return true;
  let runId: string;
  let runs: string | null = agent;
  try {
    const leftOut = await documentsLeftOut(vault.id);
    const files = await sendEdits(vault.id, dream.project_id, leftOut);
    const documents = await documentsFor(vault.id);
    const madePrivate = await documentsMadePrivate(vault.id);
    const forget = [...new Set([...madePrivate, ...leftOut])];
    await inChunks(madePrivate, (ids) => dropConflictsFor(vault.id, ids));
    if (documents.length === 0 && forget.length === 0) return false;
    await retrySkippedConflicts(vault.id);
    // Kept before the run starts, so a run this call never heard back about can still be saved.
    const cleared = await db().from("dream_texts").update({ sent: null }).eq("vault_id", vault.id).not("sent", "is", null);
    if (cleared.error) throw cleared.error;
    const sent = [...documents.map((d) => ({ vault_id: vault.id, doc_id: d.id, sent: d.text })), ...[...files].map(([doc_id, text]) => ({ vault_id: vault.id, doc_id, sent: text }))];
    await inChunks(sent, async (rows) => {
      const { error } = await db().from("dream_texts").upsert(rows, { onConflict: "vault_id,doc_id" });
      if (error) throw error;
    });
    const picked = await db().from("dreams").update({ agent }).eq("vault_id", vault.id);
    if (picked.error) throw picked.error;
    runId = (await zeroth.startRun(dream.project_id, documents, forget, agent !== null)).id;
  } catch (e) {
    // A run started by a call that ended before it could say so: take it up.
    if (!(e instanceof ZerothError) || !e.runId) throw e;
    runId = e.runId;
    // It goes on with what that call picked, which was written down before it started.
    runs = dream.agent;
  }
  const { error } = await db().from("dreams").update({ run_id: runId, agent: runs, error: null, saving_at: null, started_at: new Date().toISOString() }).eq("vault_id", vault.id);
  if (error) throw error;
  if (runs) await sendNudges([vault.owner_id], "agents");
  return true;
}

/** A line the check adds under another: it tells what both documents say, and cites one. The next check adds it again. */
const CHECK_NOTE = /^\s*(?:[-*]\s)?\s*(?:Disputed, ask a person|Out of date|Changes on \d{4}-\d{2}-\d{2}): /;

/** A page's text without what these documents said, or null when nothing else was on it. Every line of a page cites its document. */
export function withoutDocuments(body: string, docIds: readonly string[]): string | null {
  if (docIds.length === 0) return body;
  const lines = linesOf(body);
  const kept = lines.filter((line) => !docIds.some((id) => line.includes(`](${id})`)));
  if (kept.length === lines.length && !kept.some((line) => CHECK_NOTE.test(line))) return body;
  const left = kept.filter((line) => !CHECK_NOTE.test(line));
  return left.some((line) => line.trim() && !/^#{1,6}\s/.test(line)) ? left.join("\n") : null;
}

/** Save the pages a run left, each to its own file, without what the documents in `leaveOut` said. */
async function savePages(vaultId: string, pages: readonly ZerothPage[], leaveOut: readonly string[]): Promise<void> {
  const files = await dreamFiles(vaultId);
  const bases = new Map<string, string | null>();
  await inChunks([...files.values()], async (some) => {
    const { data, error } = await db().from("dream_texts").select("doc_id, sent").eq("vault_id", vaultId).in("doc_id", some.map((f) => f.id));
    if (error) throw error;
    for (const row of data as { doc_id: string; sent: string | null }[]) bases.set(row.doc_id, row.sent);
  });
  const byId = new Map(pages.map((p) => [p.id, p]));
  // A page that is not there any more held only what a forgotten document said.
  for (const pageId of files.keys()) if (!byId.has(pageId)) await deleteDreamPage(vaultId, pageId);
  for (const page of pages) {
    const file = files.get(page.id);
    const into = page.status === "merged" && page.mergedInto ? byId.get(page.mergedInto) : undefined;
    if (page.status !== "live" && into?.status !== "live") {
      if (file) await deleteDreamPage(vaultId, page.id);
      continue;
    }
    // A page made and merged away in one run never had a file, and needs none.
    if (page.status !== "live" && !file) continue;
    const body = page.status === "live" ? withoutDocuments(page.body, leaveOut) : null;
    if (page.status === "live" && body === null) {
      if (file) await deleteDreamPage(vaultId, page.id);
      continue;
    }
    const base = file && bases.get(file.id);
    await saveDreamPage(vaultId, {
      id: page.id,
      title: page.title,
      content: body ?? `This page moved to [[${into!.slug}]].`,
      path: posix.join(file ? posix.dirname(file.path ?? "") : DREAM_FOLDER, `${page.slug}.md`),
      ...(page.status === "live" && base != null ? { base } : {}),
    });
  }
}

/** Take the saving of a run that ended, so two open windows do not both save it. Null: another call has it. */
async function claimSaving(vaultId: string, runId: string): Promise<string | null> {
  const now = new Date();
  const stale = new Date(now.getTime() - SAVING_MS).toISOString();
  const { data, error } = await db().from("dreams").update({ saving_at: now.toISOString() }).eq("vault_id", vaultId).eq("run_id", runId).or(`saving_at.is.null,saving_at.lt.${stale}`).select("vault_id");
  if (error) throw error;
  return data.length ? now.toISOString() : null;
}

/** How a vault's dream is going. A run that has ended is saved first, over as many calls as it takes. */
export async function checkDream(vaultId: string): Promise<DreamStatus> {
  const dream = await dreamOf(vaultId);
  if (!dream) return { state: "never" };
  const agent = agentIn(dream);
  if (!dream.run_id) return { state: "idle", agent, finishedAt: dream.finished_at, error: dream.error };
  const run = await zeroth.run(dream.project_id, dream.run_id);
  const running: DreamStatus = { state: "running", agent, startedAt: dream.started_at, progress: run.progress };
  if (run.status === "queued" || run.status === "running") return running;

  const claim = await claimSaving(vaultId, dream.run_id);
  if (!claim) return running;
  try {
    if (run.result?.check && !(await applyCheck(vaultId, run.result.check))) return running;
    // A run takes a while: a document it read may have been made private since.
    const leaveOut = await documentsMadePrivate(vaultId);
    await inChunks(leaveOut, async (ids) => {
      const { error } = await db().from("dream_texts").update({ read: LEFT_OUT }).eq("vault_id", vaultId).in("doc_id", ids);
      if (error) throw error;
    });
    await savePages(vaultId, await zeroth.pages(dream.project_id), leaveOut);
    const failed = run.result?.dream.failed.map((f) => f.docId) ?? [];
    const reason = run.error ?? (failed.length ? `${failed.length} ${failed.length === 1 ? "document" : "documents"} could not be read. The next run tries again.` : null);
    const { error } = await db().rpc("finish_dream", { vault: vaultId, run: dream.run_id, failed: [...failed, ...leaveOut], all_failed: run.result === null, reason });
    if (error) throw error;
  } finally {
    // Left as it is when this fails: the next call may take over once it is stale.
    await db().from("dreams").update({ saving_at: null }).eq("vault_id", vaultId).eq("saving_at", claim);
  }
  // The computers that keep this vault in a folder have files to fetch.
  const people = [(await getVault(vaultId))?.owner_id ?? "", ...(await listVaultPeople(vaultId))];
  for (const kind of ["content", "structure"] as const) await sendNudges(people, kind);
  const ended = (await dreamOf(vaultId))!;
  return { state: "idle", agent, finishedAt: ended.finished_at, error: ended.error };
}
