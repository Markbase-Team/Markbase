import { answerFailure, logFailure } from "@markbase/shared/failure";
import type { Json } from "@markbase/shared/json";
import { accountOf, type DocDream, type VaultDream } from "@markbase/shared/docs";
import { instanceUrlOf } from "@markbase/server/instance-url";
import { checkDream, docDreamOf, dreamsOnFor, dreamSourceChanges, dreamSourceFiles, dreamSourceHistory, dreamSourcePages, dreamSourceUsed, dreamTemplates, hasDream, isUuid, MOST_FOUND, OwnRunError, readDreamSource, readOwnRun, saveOwnDream, searchDreamSource, searchesOf, startDream, vaultOfReadKey } from "../server";
import { endpoint, selfCheckedEndpoint } from "./define";
import { dreamSourceUrl, noDream, refusal } from "./dream-runs";
import { json } from "./respond";
import { ownVault, vaultIn } from "./vaults";

// The dream, as the app's screens ask for it: a vault's owner starts one, and
// whoever is in the vault sees how it is going. Not offered to agents: a dream costs money, and which
// documents it reads is where a person put them (all but the Private folder).

// GET — how the vault's dream is going. Saves the pages of a run that has ended.
export const vaultDreamEndpoint = endpoint({
  id: "docs_vaultDream",
  method: "GET",
  path: "/vaults/:id/dream",
  capability: null,
  scope: "read",
  summary: "How a vault's dream is going",
  humanOnly: true,
  why: "Progress for the app's Dream window; an agent reads the files the dream leaves.",
}, async (_req, { id }, a) => {
  const found = await vaultIn(id, a.actor.userId);
  if ("error" in found) return found.error;
  try {
    if (!(await hasDream(id))) return json({ available: false } satisfies VaultDream);
    return json({ available: true, ...(await checkDream(id)) } satisfies VaultDream);
  } catch (e) {
    return answerFailure("docs_vaultDream", e, { kind: "upstream" });
  }
});

// POST — start one. A run in progress is left to go on.
export const startDreamEndpoint = endpoint({
  id: "docs_startDream",
  method: "POST",
  path: "/vaults/:id/dream",
  capability: null,
  connectionAccess: "owner",
  scope: "write",
  summary: "Start a vault's dream",
  humanOnly: true,
  why: "A dream costs money, so a person starts it.",
}, async (req, { id }, a) => {
  const own = await ownVault(id, a.actor.userId);
  if ("error" in own) return own.error;
  if (!(await dreamsOnFor(own.vault.owner_id))) return noDream();
  try {
    const started = await startDream(own.vault, dreamSourceUrl(req));
    if ("refused" in started) return refusal(started);
    return json({ available: true, ...(await checkDream(id)) } satisfies VaultDream, 202);
  } catch (e) {
    return answerFailure("docs_startDream", e, { kind: "upstream" });
  }
});

// GET — whether the dream wrote this document, and where it is.
export const docDreamEndpoint = endpoint({
  id: "docs_docDream",
  method: "GET",
  path: "/docs/:id/dream",
  capability: "owner",
  scope: "read",
  summary: "Whether the dream wrote this document, or reads it",
  humanOnly: true,
  why: "What the app shows under a document; an agent sees where a document is in the list.",
}, async (_req, { id }, auth) => {
  const { author, vault, ...dream } = await docDreamOf(id);
  // With no dream, where a document is still says whether its team can open it.
  if (dream.kind !== "team" && !(vault && (await hasDream(vault)))) return json({ available: false } satisfies DocDream);
  return json({ available: true, ...dream, mine: author === accountOf(auth.actor) } satisfies DocDream);
});

// What a run of the dream reads, and where it says it is over. Markdream calls these, with the key its run was
// started with: it reads one vault, and stops working when the run ends.

const RUN_ONLY = "The caller is a run of the dream, proven by the key it was started with; no account is behind the call.";

/** The vault the caller's key reads, or null. */
async function vaultRead(req: Request): Promise<string | null> {
  const key = req.headers.get("authorization")?.match(/^Bearer (\S+)$/)?.[1];
  return key ? vaultOfReadKey(key) : null;
}

const noKey = () => json({ error: "This key does not read a vault (any more)." }, 401);

const notThere = (why: "deleted" | "refused") => (why === "deleted" ? json({ error: "This file was deleted." }, 410) : json({ error: "No such file for this run." }, 404));
const badCursor = () => json({ error: "after is the next of an earlier answer." }, 400);

// GET — the files that changed since the last run.
export const dreamChangesEndpoint = selfCheckedEndpoint({
  id: "docs_dreamChanges",
  method: "GET",
  path: "/dream/changes",
  capability: null,
  scope: "read",
  params: [{ name: "after", type: "string", description: "The next of an earlier answer, for the files after it." }],
  summary: "The files that changed since the last run of the dream",
  humanOnly: true,
  why: "For Markdream, with the key of its run; an agent reads a document's timeline.",
}, RUN_ONLY, async (req) => {
  const vaultId = await vaultRead(req);
  if (!vaultId) return noKey();
  const after = new URL(req.url).searchParams.get("after");
  if (after !== null && !isUuid(after)) return badCursor();
  return json(await dreamSourceChanges(vaultId, after));
});

// GET — the dream's own pages, with the ones it is not to make again.
export const dreamPagesEndpoint = selfCheckedEndpoint({
  id: "docs_dreamPages",
  method: "GET",
  path: "/dream/pages",
  capability: null,
  scope: "read",
  params: [{ name: "after", type: "string", description: "The next of an earlier answer, for the pages after it." }],
  summary: "The dream's own pages, the ones a person deleted too",
  humanOnly: true,
  why: "For Markdream, with the key of its run; an agent lists documents with docs_listDocs.",
}, RUN_ONLY, async (req) => {
  const vaultId = await vaultRead(req);
  if (!vaultId) return noKey();
  const after = new URL(req.url).searchParams.get("after");
  if (after !== null && !isUuid(after)) return badCursor();
  return json(await dreamSourcePages(vaultId, after));
});

// GET — the files the run may read: the vault's Knowledge, and the dream's own pages.
export const dreamFilesEndpoint = selfCheckedEndpoint({
  id: "docs_dreamFiles",
  method: "GET",
  path: "/dream/files",
  capability: null,
  scope: "read",
  params: [
    { name: "folder", type: "string", description: "Only what is right inside this folder, with the folders in it. Empty for the top of the vault. Left out, the files of every folder." },
    { name: "after", type: "string", description: "The next of an earlier answer, for the files after it." },
  ],
  summary: "The files a run of the dream reads, a folder at a time or all of them",
  humanOnly: true,
  why: "For Markdream, with the key of its run; an agent lists documents with docs_listDocs.",
}, RUN_ONLY, async (req) => {
  const vaultId = await vaultRead(req);
  if (!vaultId) return noKey();
  const query = new URL(req.url).searchParams;
  const after = query.get("after");
  if (after !== null && !isUuid(after)) return badCursor();
  return json(await dreamSourceFiles(vaultId, query.get("folder"), after));
});

// GET — what agents open most: which topics matter to whoever reads the pages.
export const dreamUsedEndpoint = selfCheckedEndpoint({
  id: "docs_dreamUsed",
  method: "GET",
  path: "/dream/used",
  capability: null,
  scope: "read",
  summary: "The documents agents opened on the most days of the last month",
  humanOnly: true,
  why: "For Markdream, with the key of its run; a person sees who read a document in its Analytics.",
}, RUN_ONLY, async (req) => {
  const vaultId = await vaultRead(req);
  if (!vaultId) return noKey();
  // A run goes on without it: it only says what comes first.
  return json({ files: await dreamSourceUsed(vaultId).catch((e) => (logFailure("docs_dreamUsed", e), [])) });
});

// GET — what agents searched the vault for: the words people look for, and what no document answers.
export const dreamSearchedEndpoint = selfCheckedEndpoint({
  id: "docs_dreamSearched",
  method: "GET",
  path: "/dream/searched",
  capability: null,
  scope: "read",
  summary: "What agents searched the vault for in the last 30 days",
  humanOnly: true,
  why: "For Markdream, with the key of its run: the words are kept for the vault's dream alone.",
}, RUN_ONLY, async (req) => {
  const vaultId = await vaultRead(req);
  if (!vaultId) return noKey();
  return json({ searches: await searchesOf(vaultId).catch((e) => (logFailure("docs_dreamSearched", e), [])) });
});

// GET — the files that people laid out for the dream to fill in.
export const dreamTemplatesEndpoint = selfCheckedEndpoint({
  id: "docs_dreamTemplates",
  method: "GET",
  path: "/dream/templates",
  capability: null,
  scope: "read",
  summary: "The templates a run of the dream fills files in from",
  humanOnly: true,
  why: "For Markdream, with the key of its run; an agent reads a template as the document it is.",
}, RUN_ONLY, async (req) => {
  const vaultId = await vaultRead(req);
  if (!vaultId) return noKey();
  return json({ templates: await dreamTemplates(vaultId) });
});

// POST — the files closest to some words. A body, so that no text of a document is in a URL.
export const dreamSearchEndpoint = selfCheckedEndpoint({
  id: "docs_dreamSearch",
  method: "POST",
  path: "/dream/search",
  capability: null,
  scope: "read",
  params: [
    { name: "query", type: "string", description: "The words to look for: a question, a name, or a passage.", required: true },
    { name: "kind", type: "string", description: "Only documents (document), or only the dream's pages (page)." },
    { name: "limit", type: "number", description: `How many files, at most ${MOST_FOUND}. 10 when left out.` },
  ],
  summary: "Search the files a run of the dream reads, closest first",
  humanOnly: true,
  why: "For Markdream, with the key of its run; an agent searches with docs_searchDocs.",
}, RUN_ONLY, async (req) => {
  const vaultId = await vaultRead(req);
  if (!vaultId) return noKey();
  const body: { query?: string; kind?: string; limit?: number } | null = await req.json().catch(() => null);
  if (typeof body?.query !== "string") return json({ error: "Say what to look for, as query." }, 400);
  const { query, kind = null, limit = 10 } = body;
  if (kind !== null && kind !== "document" && kind !== "page") return json({ error: "kind is document or page." }, 400);
  if (!Number.isInteger(limit) || limit < 1 || limit > MOST_FOUND) return json({ error: `limit is a whole number from 1 to ${MOST_FOUND}.` }, 400);
  return json({ files: await searchDreamSource(vaultId, query, kind, limit) });
});

/** A whole number from 1, or null when it was not given. Undefined when it is something else. */
function countIn(query: URLSearchParams, name: string): number | null | undefined {
  const given = query.get(name);
  if (given === null) return null;
  return /^[1-9]\d{0,8}$/.test(given) ? Number(given) : undefined;
}

// GET — one of them, whole or in part, as it is now or as it was.
export const dreamFileEndpoint = selfCheckedEndpoint({
  id: "docs_dreamFile",
  method: "GET",
  path: "/dream/files/:id",
  capability: null,
  scope: "read",
  params: [
    { name: "version", type: "string", description: "A version an earlier read gave, or the number of one in the file's history, instead of the text as it is now." },
    { name: "from", type: "number", description: "The first line to read, counted from 1." },
    { name: "lines", type: "number", description: "How many lines to read." },
  ],
  summary: "Read a file for a run of the dream",
  humanOnly: true,
  why: "For Markdream, with the key of its run; an agent reads a document with docs_readDoc.",
}, RUN_ONLY, async (req, { id }) => {
  const vaultId = await vaultRead(req);
  if (!vaultId) return noKey();
  const query = new URL(req.url).searchParams;
  const [version, from, lines] = [query.get("version"), countIn(query, "from"), countIn(query, "lines")];
  if (version !== null && !/^\d{1,9}(-[0-9a-f]{16})?$/.test(version)) return json({ error: "No such version of this file." }, 404);
  if (from === undefined || lines === undefined) return json({ error: "from and lines are whole numbers from 1." }, 400);
  const part = from === null && lines === null ? null : { from: from ?? 1, lines: lines ?? Infinity };
  const file = await readDreamSource(vaultId, id, { version, part });
  return typeof file === "string" ? notThere(file) : json(file);
});

// GET — what happened to one of them.
export const dreamFileHistoryEndpoint = selfCheckedEndpoint({
  id: "docs_dreamFileHistory",
  method: "GET",
  path: "/dream/files/:id/history",
  capability: null,
  scope: "read",
  params: [{ name: "before", type: "number", description: "The older of an earlier answer, for the versions before it." }],
  summary: "What happened to a file, for a run of the dream",
  humanOnly: true,
  why: "For Markdream, with the key of its run; an agent asks docs_docTimeline.",
}, RUN_ONLY, async (req, { id }) => {
  const vaultId = await vaultRead(req);
  if (!vaultId) return noKey();
  const before = countIn(new URL(req.url).searchParams, "before");
  if (before === undefined) return json({ error: "before is the older of an earlier answer." }, 400);
  const history = await dreamSourceHistory(vaultId, id, before ?? Infinity);
  return typeof history === "string" ? notThere(history) : json(history);
});

// POST { run } — the run is over: save what it found, without waiting for someone to ask.
export const dreamDoneEndpoint = selfCheckedEndpoint({
  id: "docs_dreamDone",
  method: "POST",
  path: "/dream/done",
  capability: null,
  scope: "write",
  params: [{ name: "run", type: "string", description: "The run that ended.", required: true }],
  summary: "Say a run of the dream is over; saved is false while there is more to save",
  humanOnly: true,
  why: "For Markdream, with the key of its run.",
}, RUN_ONLY, async (req) => {
  // The key stops working once all of it is saved, so a second call for the same run is refused.
  const vaultId = await vaultRead(req);
  if (!vaultId) return noKey();
  try {
    return json({ saved: (await checkDream(vaultId)).state !== "running" });
  } catch (e) {
    return answerFailure("docs_dreamDone", e, { kind: "upstream" });
  }
});

// POST — what a run its owner did has found. Sent again, the same, while saved is false.
export const dreamResultEndpoint = selfCheckedEndpoint({
  id: "docs_dreamResult",
  method: "POST",
  path: "/dream/result",
  capability: null,
  scope: "write",
  params: [
    { name: "run", type: "string", description: "The run that ended.", required: true },
    { name: "result", type: "json", description: "What markdream gave. Left out when there is nothing." },
    { name: "error", type: "string", description: "Why there is no result, for a person." },
    { name: "cost", type: "number", description: "Dollars the run spent, when that is known." },
  ],
  summary: "Hand in what your own run of the dream found; saved is false while there is more to save",
  humanOnly: true,
  why: "For the markdream command, with the key of its run.",
}, RUN_ONLY, async (req) => {
  // As with done, the key stops working once all of it is saved.
  const vaultId = await vaultRead(req);
  if (!vaultId) return noKey();
  try {
    const { run, ...ended } = readOwnRun((await req.json().catch(() => null)) as Json);
    const saved = await saveOwnDream(vaultId, run, ended);
    return saved === null ? json({ error: "This is not a run you do yourself, or it is over." }, 409) : json({ saved });
  } catch (e) {
    if (e instanceof OwnRunError) return json({ error: e.message }, 400);
    return answerFailure("docs_dreamResult", e);
  }
});
