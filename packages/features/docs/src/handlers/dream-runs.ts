import { answerFailure } from "@markbase/shared/failure";
import { getMarkdown, INDEX_NAME, INDEX_PATH, KNOWLEDGE, PRIVATE_FOLDER, type DreamFinding, type DreamPageSummary, type DreamRunDetail, type DreamRuns, type DreamRunSummary, type DreamSpending } from "@markbase/shared/docs";
import { documentIdFromPath, documentIdFromUrl } from "@markbase/shared/document-url";
import { LimitReached } from "@markbase/shared/limits";
import { instanceUrlOf } from "@markbase/server/instance-url";
import { ANSWER_LINES, ANSWERS_BETWEEN_DREAMS, allowanceOf, checkDream, filesToRead, findingsOf, getDocument, hasDream, isUuid, livePages, mayShareIn, readDocCrdt, roomForDocument, runOfVault, runsOf, saveAnswer, spendingOf, startDream, startOwnDream, stopDream, markDreamIntroAnswered, dreamsOnFor, isAutomatic, setAutomatic, type DreamRunRow, type SaveOutcome, type StartRefused } from "../server";
import { endpoint } from "./define";
import { EDITORS_SHARE } from "./documents";
import { docLink } from "./doc-link";
import { json } from "./respond";
import { ownVault, vaultIn } from "./vaults";

// A vault's dream, for everyone who runs one: the app, the command line, an
// agent, or a developer with a key. Start a run, follow it, and read what it
// changed, what it found and the pages it keeps. Anyone in the vault may read
// them; its owner starts and stops runs, which cost money.

/** Where this instance answers a run's reads. */
export const dreamSourceUrl = (req: Request): string => `${instanceUrlOf(req.headers)}/api/v1/dream`;

const REFUSALS: Record<Exclude<StartRefused["refused"], "month_used">, [string, number]> = {
  nothing_new: ["Nothing has changed since the last dream.", 409],
  nothing_to_read: [`There is nothing in ${KNOWLEDGE} to read. Write something, or move a document out of ${PRIVATE_FOLDER}, first.`, 409],
  credit_used: ["This account has used its free dream credit. Contact us to run more.", 402],
  credit_over: ["This account's free dream credit has expired. Contact us to run more.", 402],
  other_run_going: ["A dream of another of your vaults is going. Start this one when it ends.", 409],
  too_many_today: ["Today's free dreams are used up. Try again tomorrow.", 429],
};

/** Why a dream did not start, with a `code` for a program. */
export function refusal(why: StartRefused): Response {
  if (why.refused === "month_used") {
    const day = new Date(why.until).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
    return json({ error: `This month's dreamed documents are used up. Dreams start again on ${day}.`, code: why.refused, renews_at: why.until }, 402);
  }
  const [error, status] = REFUSALS[why.refused];
  return json({ error, code: why.refused }, status);
}

/** The instance can run none, or not for this vault's owner yet. */
export const noDream = () => json({ error: "There are no dreams here." }, 404);
const noRun = () => json({ error: "This vault has no such run." }, 404);
const noPage = () => json({ error: "The dream has no such page in this vault." }, 404);

const summaryOf = (row: DreamRunRow): DreamRunSummary => ({
  id: row.id,
  status: row.status,
  error: row.error,
  ended_by: row.ended_by,
  started_at: row.started_at,
  ended_at: row.ended_at,
  documents_read: row.documents_read,
  pages_changed: row.changed_pages.length,
  findings: { new: row.new_findings.length, resolved: row.resolved_findings },
});

/** A run with what it changed, by the names things have now. */
async function detailOf(vaultId: string, row: DreamRunRow, { waiting, progress }: Pick<DreamRunDetail, "waiting" | "progress">): Promise<DreamRunDetail> {
  const [files, pages] = await Promise.all([filesToRead(vaultId, [...new Set([...row.changed_documents, ...row.failed_documents.map((f) => f.id).filter(isUuid)])]), livePages(vaultId)]);
  const byPage = new Map(pages.map((p) => [p.pageId, p]));
  return {
    ...summaryOf(row),
    waiting,
    progress,
    changes: {
      documents: row.changed_documents.flatMap((id) => (files.has(id) ? [{ id, title: files.get(id)!.title }] : [])),
      pages: row.changed_pages.flatMap(({ id, status }) => {
        const page = byPage.get(id);
        return page ? [{ id: page.docId, title: page.title, status }] : [];
      }),
      findings: row.new_findings,
    },
    failed: row.failed_documents.flatMap(({ id, error }) => (files.has(id) ? [{ id, title: files.get(id)!.title, error }] : [])),
  };
}

// POST — start a run. A run in progress is named, not joined.
export const startRunEndpoint = endpoint({
  id: "docs_startRun",
  method: "POST",
  path: "/vaults/:id/runs",
  capability: null,
  connectionAccess: "editor",
  scope: "write",
  summary: "Start a run of a vault's dream",
  humanOnly: true,
  why: "A dream costs money, so a person starts it, or a program they wrote.",
}, async (req, { id }, a) => {
  const own = await ownVault(id, a.actor.userId);
  if ("error" in own) return own.error;
  if (!(await dreamsOnFor(own.vault.owner_id))) return noDream();
  try {
    const started = await startDream(own.vault, dreamSourceUrl(req));
    if ("refused" in started) return refusal(started);
    if (started.already) return json({ error: "A run of this vault is going.", code: "already_running", run_id: started.run }, 409);
    return json({ id: started.run, status: "running" } satisfies Pick<DreamRunSummary, "id" | "status">, 202);
  } catch (e) {
    return answerFailure("docs_startRun", e, { kind: "upstream" });
  }
});

// POST — start a run that the owner does with markdream on their own computer. The key it is given reads the vault until the run ends, and hands in its result.
export const startOwnRunEndpoint = endpoint({
  id: "docs_startOwnRun",
  method: "POST",
  path: "/vaults/:id/own-runs",
  capability: null,
  connectionAccess: "editor",
  scope: "write",
  summary: "Start a run of a vault's dream that you do yourself, with markdream on your computer",
  humanOnly: true,
  why: "For the markdream command, which its owner runs: a dream costs them money.",
}, async (req, { id }, a) => {
  const own = await ownVault(id, a.actor.userId);
  if ("error" in own) return own.error;
  try {
    const started = await startOwnDream(own.vault);
    if ("refused" in started) return refusal(started);
    if ("going" in started) return json({ error: "A run of this vault is going.", code: "already_running", run_id: started.going }, 409);
    return json({ id: started.run, source: { url: dreamSourceUrl(req), key: started.key } }, 201);
  } catch (e) {
    return answerFailure("docs_startOwnRun", e);
  }
});

// GET — the vault's runs.
export const listRunsEndpoint = endpoint({
  id: "docs_listRuns",
  method: "GET",
  path: "/vaults/:id/runs",
  capability: null,
  scope: "read",
  summary: "List the runs of a vault's dream, newest first",
  skill: {
    whenToUse: "To see when the dream last read a vault, whether a run is going, and how much each changed.",
    input: "(nothing)",
    output: "{ available, starts, credit: { state: open | used | over, left, total (dollars), ends_at, unused: true until a first dream begins its days } | null, monthly: { plan: pro | team, left, total (documents), renews_at } | null, automatic: does it dream by itself at night | null, runs: [{ id, status: running | completed | failed | stopped, error, ended_by, started_at, ended_at, documents_read, pages_changed, findings: { new, resolved } }] }",
    example: `curl -s -H "$AUTH" -H "$CLIENT" "$BASE/vaults/$VAULT_ID/runs" | jq '.runs[0]'`,
  },
}, async (_req, { id }, a) => {
  const at = await vaultIn(id, a.actor.userId);
  if ("error" in at) return at.error;
  try {
    const starts = await dreamsOnFor(at.vault.owner_id);
    const theirs = starts && at.role === "owner";
    const [available, runs, { credit, monthly }, automatic] = await Promise.all([hasDream(id), runsOf(id), theirs ? allowanceOf(a.actor.userId) : { credit: null, monthly: null }, theirs ? isAutomatic(id) : null]);
    return json({ available, starts, credit, monthly, automatic, runs: runs.map(summaryOf) } satisfies DreamRuns);
  } catch (e) {
    return answerFailure("docs_listRuns", e);
  }
});

// GET — one run. Asking about one that has just ended saves what it found.
export const readRunEndpoint = endpoint({
  id: "docs_readRun",
  method: "GET",
  path: "/vaults/:id/runs/:run",
  capability: null,
  scope: "read",
  summary: "Read one run of a vault's dream: how far it is, or what it changed",
  skill: {
    whenToUse: "To follow a run that is going, or to see which documents, pages and findings a finished one changed.",
    input: "(nothing)",
    output: "the run as docs_listRuns gives it, with waiting: true while other vaults' runs are before it, progress: { stage, done, total } | null, changes: { documents: [{ id, title }], pages: [{ id, title, status }], findings: [id] } and failed: [{ id, title, error }]",
    example: `curl -s -H "$AUTH" -H "$CLIENT" "$BASE/vaults/$VAULT_ID/runs/$RUN_ID" | jq '.changes'`,
  },
}, async (_req, { id, run }, a) => {
  const at = await vaultIn(id, a.actor.userId);
  if ("error" in at) return at.error;
  if (!isUuid(run)) return noRun();
  try {
    let row = await runOfVault(id, run);
    if (!row) return noRun();
    let going: Pick<DreamRunDetail, "waiting" | "progress"> = { waiting: false, progress: null };
    if (row.status === "running") {
      const now = await checkDream(id);
      if (now.state === "running") going = now;
      else row = (await runOfVault(id, run)) ?? row;
    }
    return json((await detailOf(id, row, going)) satisfies DreamRunDetail);
  } catch (e) {
    return answerFailure("docs_readRun", e, { kind: "upstream" });
  }
});

// DELETE — stop a run that is going. It stays in the list.
export const stopRunEndpoint = endpoint({
  id: "docs_stopRun",
  method: "DELETE",
  path: "/vaults/:id/runs/:run",
  capability: null,
  connectionAccess: "editor",
  scope: "write",
  summary: "Stop a run of a vault's dream",
  humanOnly: true,
  why: "Who starts a dream stops it.",
}, async (_req, { id, run }, a) => {
  const own = await ownVault(id, a.actor.userId);
  if ("error" in own) return own.error;
  if (!isUuid(run)) return noRun();
  try {
    if (!(await runOfVault(id, run))) return noRun();
    if (!(await stopDream(id, run))) return json({ error: "This run is over.", code: "already_over" }, 409);
    return json({ id: run, status: "stopped" } satisfies Pick<DreamRunSummary, "id" | "status">);
  } catch (e) {
    return answerFailure("docs_stopRun", e, { kind: "upstream" });
  }
});

// PATCH { automatic, time_zone? } — whether the vault dreams by itself, at night, when something in it changed.
export const setDreamSettingsEndpoint = endpoint({
  id: "docs_setDreamSettings",
  method: "PATCH",
  path: "/vaults/:id/dream-settings",
  capability: null,
  connectionAccess: "owner",
  scope: "write",
  params: [
    { name: "automatic", type: "boolean", required: true, description: "Dream by itself at night, when something changed. It uses the owner's monthly documents or credit." },
    { name: "time_zone", type: "string", description: "Whose night it is, like America/Los_Angeles. UTC when left out." },
  ],
  summary: "Turn a vault's automatic dreams on or off",
  humanOnly: true,
  why: "These dreams cost money, so the vault's owner decides.",
}, async (req, { id }, a) => {
  const own = await ownVault(id, a.actor.userId);
  if ("error" in own) return own.error;
  const body: { automatic?: boolean; time_zone?: string } | null = await req.json().catch(() => null);
  const { automatic, time_zone: zone = "UTC" } = body ?? {};
  if (typeof automatic !== "boolean") return json({ error: "automatic is true or false." }, 400);
  try {
    // Off is always possible.
    if (automatic && !(await dreamsOnFor(own.vault.owner_id))) return noDream();
    if (typeof zone !== "string" || !zone || !(await setAutomatic(id, automatic ? zone : null))) return json({ error: "time_zone is one like America/Los_Angeles." }, 400);
    return json({ automatic });
  } catch (e) {
    return answerFailure("docs_setDreamSettings", e);
  }
});

// GET — every place the dream found two documents of the vault disagree.
export const listFindingsEndpoint = endpoint({
  id: "docs_listFindings",
  method: "GET",
  path: "/vaults/:id/findings",
  capability: null,
  scope: "read",
  summary: "List a vault's findings: where its dream saw two documents disagree",
  skill: {
    whenToUse: "To find outdated or conflicting facts across a vault, with the exact passages and what each should say. An open one waits for a person to choose; a changed one was corrected as a tracked change.",
    input: "(nothing)",
    output: "{ findings: [{ id, kind: conflict | outdated, state: open | changed | settled, reason, created_at, targets: [{ in: document | page, id, title, anchor: { exact, prefix, suffix, line } | null, new_text }], evidence: [{ in, id, title, anchor }] }] }",
    example: `curl -s -H "$AUTH" -H "$CLIENT" "$BASE/vaults/$VAULT_ID/findings" | jq '.findings[] | select(.state == "open")'`,
  },
}, async (_req, { id }, a) => {
  const at = await vaultIn(id, a.actor.userId);
  if ("error" in at) return at.error;
  try {
    return json({ findings: await findingsOf(id) } satisfies { findings: DreamFinding[] });
  } catch (e) {
    return answerFailure("docs_listFindings", e);
  }
});

// GET — the pages the dream keeps about the vault.
export const listPagesEndpoint = endpoint({
  id: "docs_listPages",
  method: "GET",
  path: "/vaults/:id/pages",
  capability: null,
  scope: "read",
  summary: "List a vault's pages: what its dream keeps about each subject",
  skill: {
    whenToUse: "To get an overview of a vault before reading its documents: each page gathers what they say about one subject.",
    input: "(nothing)",
    output: "{ pages: [{ id, title, path, updated_at, url }] }",
    example: `curl -s -H "$AUTH" -H "$CLIENT" "$BASE/vaults/$VAULT_ID/pages" | jq '.pages[].title'`,
  },
}, async (req, { id }, a) => {
  const at = await vaultIn(id, a.actor.userId);
  if ("error" in at) return at.error;
  try {
    const pages = (await livePages(id)).filter((p) => !p.moved);
    return json({ pages: pages.map(({ docId: page, title, path, updated_at }) => ({ id: page, title, path, updated_at, url: docLink(req, a.actor.userId, { id: page, owner_id: at.vault.owner_id, vault_id: id }, at.role === "member") }) satisfies DreamPageSummary & { url: string }) });
  } catch (e) {
    return answerFailure("docs_listPages", e);
  }
});

// GET — one of them, with its text.
export const readPageEndpoint = endpoint({
  id: "docs_readPage",
  method: "GET",
  path: "/vaults/:id/pages/:page",
  capability: null,
  scope: "read",
  summary: "Read a vault's page: what its documents say about one subject, with sources",
  skill: {
    whenToUse: "To answer from what a whole vault says about a subject, with a source to quote for each line. Read the page `__index__` first: under \"Where to look\" it says which page or document holds what. What stands above that is for the person, so leave it unless they ask what needs them.",
    input: "(nothing): `__index__` as the page is the vault's index",
    output: "{ page: { id, title, path, updated_at, url, content } }",
    example: `curl -s -H "$AUTH" -H "$CLIENT" "$BASE/vaults/$VAULT_ID/pages/$PAGE_ID" | jq -r '.page.content'`,
  },
}, async (req, { id, page: pageId }, a) => {
  const at = await vaultIn(id, a.actor.userId);
  if ("error" in at) return at.error;
  try {
    const page = (await livePages(id)).find((p) => p.docId === pageId || (pageId === INDEX_NAME && p.path === INDEX_PATH));
    const row = page && (await getDocument(page.docId));
    if (!page || !row) return noPage();
    const { title, path, updated_at } = page;
    const content = await readDocCrdt(row.id, row.content, getMarkdown);
    return json({ page: { id: row.id, title, path, updated_at, url: docLink(req, a.actor.userId, row, at.role === "member"), content } });
  } catch (e) {
    return answerFailure("docs_readPage", e);
  }
});

const NOT_SAVED: Record<Exclude<Extract<SaveOutcome, { refused: string }>["refused"], "similar_pages">, [string, number]> = {
  no_such_page: ["The dream has no such page in this vault.", 404],
  name_taken: ["A page has this title already. Read it with docs_listPages and docs_readPage, and give its id as page to add to it.", 409],
  deleted_by_person: ["A person deleted a page of this title, so it is not made again.", 409],
  too_many_answers: [`${ANSWERS_BETWEEN_DREAMS} pages were added since the last dream. Add to one of them, or wait until the next dream has tidied them.`, 409],
};

// POST — an agent's answer that is worth keeping, as a page or on one.
export const savePageEndpoint = endpoint({
  id: "docs_savePage",
  method: "POST",
  path: "/vaults/:id/pages",
  capability: null,
  connectionAccess: "editor",
  scope: "write",
  params: [
    { name: "title", type: "string", description: "What the answer is about, in a few English words." },
    { name: "content", type: "string", description: `The answer in markdown, at most ${ANSWER_LINES} lines. Every line but a heading ends with its source: [document title](document id): "exact words copied from it", with no double quote inside.` },
    { name: "page", type: "string", required: false, description: "The id of the page to add it to. Left out, it becomes a page of its own." },
    { name: "separate", type: "boolean", required: false, description: "true once you read the pages you were shown as similar, and none is about this." },
  ],
  summary: "Keep a good answer as one of a vault's pages, for the next person who asks",
  skill: {
    whenToUse: `After you answered a question from two or more documents of a vault, when no page of it says the answer yet and someone is likely to ask again. Do it without asking, and tell the person in one line with the link. Not for what one document says by itself, for guesses, or for anything from a document outside ${KNOWLEDGE}. When it answers similar_pages, read them, and add to the one it belongs on. Also for a quick start page, when the person asks for one that others can read: the index is never published.`,
    input: "{ title, content, page?, separate? }",
    output: "{ page: { id, url } }, or an error with a code; similar_pages comes with pages: [{ id, title, url }]",
    example: `curl -s -X POST -H "$AUTH" -H "$CLIENT" -H 'content-type: application/json' \\
  -d '{"title":"Trial and refunds","content":"- The trial is 14 days. [Pricing]('$DOC_ID'): \\"a 14 day trial\\"\\n- Refunds take 5 days. [Support]('$OTHER_ID'): \\"refunded within 5 days\\""}' "$BASE/vaults/$VAULT_ID/pages"`,
  },
}, async (req, { id }, a) => {
  const at = await vaultIn(id, a.actor.userId);
  if ("error" in at) return at.error;
  const body: { title?: string; content?: string; page?: string; separate?: boolean } | null = await req.json().catch(() => null);
  const { title, content, page = null, separate = false } = body ?? {};
  if (!(await mayShareIn(at.vault, a.actor.userId))) return json({ error: EDITORS_SHARE }, 403);
  if (typeof title !== "string" || !title.trim() || typeof content !== "string" || !content.trim()) return json({ error: "Give a title and content." }, 400);
  if (page !== null && typeof page !== "string") return json({ error: "page is the id of a page." }, 400);
  const link = (doc: string) => docLink(req, a.actor.userId, { id: doc, owner_id: at.vault.owner_id, vault_id: id }, at.role === "member");
  try {
    if (!(await hasDream(id))) return noDream();
    const site = instanceUrlOf(req.headers, new URL(req.url).origin);
    const outcome = await saveAnswer(id, a.actor, { title, content, page, separate: separate === true }, (href) => documentIdFromUrl(href, site) ?? documentIdFromPath(href) ?? href, () => roomForDocument(req.headers, id, a.actor.userId, content));
    if ("saved" in outcome) return json({ page: { id: outcome.saved, url: link(outcome.saved) } });
    if ("problems" in outcome) return json({ error: `Nothing was saved. ${outcome.problems.join(" ")}`, code: "not_a_page", problems: outcome.problems }, 422);
    if (outcome.refused === "similar_pages") return json({ error: "Nothing was saved yet. Read these pages: when one is about this, give its id as page to add to it. When none is, send it again with separate: true.", code: outcome.refused, pages: outcome.pages.map((p) => ({ id: p.docId, title: p.title, url: link(p.docId) })) }, 409);
    const [error, status] = NOT_SAVED[outcome.refused];
    return json({ error, code: outcome.refused }, status);
  } catch (e) {
    if (e instanceof LimitReached) throw e;
    return answerFailure("docs_savePage", e);
  }
});

// GET — the caller's credit for dreams and their plan's month, and what each dream took from them.
export const readSpendingEndpoint = endpoint({
  id: "docs_readDreamSpending",
  method: "GET",
  path: "/me/dream-credit",
  capability: null,
  scope: "read",
  summary: "The account's credit and monthly documents for dreams, and what each dream took from them",
  humanOnly: true,
  why: "What the app's Settings shows of the person's credit; an agent reads it with docs_listRuns.",
}, async (_req, _params, a) => {
  try {
    return json(((await dreamsOnFor(a.actor.userId)) ? await spendingOf(a.actor.userId) : { credit: null, monthly: null, introduce: null, dreams: [] }) satisfies DreamSpending);
  } catch (e) {
    return answerFailure("docs_readDreamSpending", e);
  }
});

// POST — the person answered the window that tells them about dreams. It does not open again.
export const answerIntroEndpoint = endpoint({
  id: "docs_answerDreamIntro",
  method: "POST",
  path: "/me/dream-credit/introduced",
  capability: null,
  scope: "write",
  summary: "Note that this account has been told about dreams",
  humanOnly: true,
  why: "Whether the app tells the person about dreams again.",
}, async (_req, _params, a) => {
  try {
    await markDreamIntroAnswered(a.actor.userId);
    return json({ ok: true });
  } catch (e) {
    return answerFailure("docs_answerDreamIntro", e);
  }
});
