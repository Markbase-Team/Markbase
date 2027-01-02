import { answerFailure } from "@markbase/shared/failure";
import { callerFromHeaders } from "@markbase/shared/auth";
import { accountOf, applyAnchoredEdit, DRAFT_LIMIT, fileOf, setMarkdown, textFollowsFile, versionCreditText, versionText } from "@markbase/shared/docs";
import { atLeast, editDocCrdt, isTurfWar, lastReadBy, playWelcomeEdit, showAgent, versionCredit, withinDocumentSize, withVersion } from "../server";
import { LimitReached } from "@markbase/shared/limits";
import { endpoint } from "./define";
import { docLink } from "./doc-link";
import { json } from "./respond";
import { agentTurfEdit } from "./turf-war";

// The write paths into a document's CRDT besides a snapshot (crdt.ts): replace
// a quoted passage, or make a past version the head.

// POST — the agent-friendly edit path. Body: { quote, insert } — "replace the
// text matching `quote` with `insert`". We resolve the anchor and apply the
// edit to the SAME CRDT Y.Doc the browser editor and vault daemon sync, so
// agent and human edits converge. No whole-document diff; no version CAS
// (concurrent edits merge in the CRDT rather than conflict).
export const editDocEndpoint = endpoint({
  id: "docs_editDoc",
  method: "POST",
  path: "/docs/:id/edits",
  capability: "editor",
  scope: "write",
  params: [
    { name: "quote", type: "string", required: true, description: "Exact rendered text to replace (no markdown syntax)." },
    { name: "insert", type: "string", required: true, description: "Replacement markdown (structure preserved)." },
  ],
  summary: "Edit a passage (quote → insert) — the only way to change a doc",
  skill: {
    whenToUse:
      "Every change to an existing document. `quote` matches the rendered text (no markdown syntax — `ready`, not `**ready**`); `insert` is markdown whose structure is preserved (inline marks merge; headings/lists become real blocks). To add, quote an anchor line and repeat it at the start of `insert`. After the last edit of a request, call `docs_showChanges` once.",
    input: '{ quote: string (rendered text), insert: markdown }',
    output: '{ ok: true, url }  ·  422 if the quote didn’t match, or someone changed it since you read it (the error says who): read again',
    example: `curl -s -X POST -H "$AUTH" -H "$CLIENT" -H 'content-type: application/json' \\
  -d '{"quote":"Status: draft","insert":"Status: **ready**"}' "$BASE/docs/$ID/edits"`,
  },
}, async (req, { id }, auth) => {
  let body: { quote?: string; insert?: string } = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  if (typeof body.quote !== "string" || typeof body.insert !== "string") {
    return json({ error: "quote and insert (strings) required" }, 400);
  }
  const quote = body.quote;
  const insert = body.insert;

  // On the game's page an edit is a move, and anyone who can read it may make one.
  if (isTurfWar(id)) {
    const answer = await agentTurfEdit(req, auth, quote, insert);
    if (answer) return answer;
    if (!atLeast(auth.capability, "editor")) {
      return json({ error: "On this page an edit is a move: quote a square as it stands (`Cf⬜`) and insert it with your team's sign, your name and a line if you like (`Cf🟦 Nova: hello`). \"How agents play\" on the page has the others." }, 422);
    }
  }

  const file = fileOf(auth.doc.content);
  if (file) return json({ error: textFollowsFile(file) }, 422);

  // Said while the edit is being saved, so a reader's eye is at the passage when it changes.
  const shown = showAgent(id, auth, "writing", { quote });
  try {
    // The words it quotes are the ones it read: where they were then, not the
    // first place they stand now that someone else has changed that line.
    const caller = callerFromHeaders(req.headers);
    const readAt = caller?.via === "api_key" ? await lastReadBy(id, caller.key.id) : null;
    const read = readAt === null ? null : { at: readAt, by: versionCreditText(versionCredit(auth.actor)) };
    // The seam records the edit as a version in the actor's name, so /history
    // and "Who wrote it" see it even for a doc no browser has open.
    //
    // Edit the markdown source where the quote can be found there, so the
    // rest of the document keeps the formatting it was written with. Only a
    // quote that exists solely in the rendered projection (across a hard
    // wrap or a block boundary) falls back to deriving and re-serializing —
    // which used to be the only path, and flattened tables on every agent
    // edit.
    await withinDocumentSize(
      req.headers,
      auth.doc.owner_id,
      (doc) => applyAnchoredEdit(doc, { quote, insert, read }),
      (change) => editDocCrdt(id, auth.doc.content, { actor: auth.actor }, change)
    );
    await shown;
  } catch (e) {
    await shown;
    await showAgent(id, auth, "here");
    if (e instanceof LimitReached) throw e; // endpoint() answers it
    // A quote that no longer matches is a client error, not a server fault.
    return answerFailure("docs_editDoc", e, { expected: { matching: /anchor not found/i, status: 422 } });
  }
  return json({ ok: true, url: docLink(req, accountOf(auth.actor), auth.doc, auth.team) });
}, { has: isTurfWar, need: "viewer" });

// POST — an agent says what it is doing between a read and an edit, which
// nothing else can tell. It goes to whoever has the document open and is
// stored nowhere. `draft` is how text can be seen as it is written: an edit
// arrives whole, so an agent that streams its answer sends what it has so far.
export const showWorkEndpoint = endpoint({
  id: "docs_showWork",
  method: "POST",
  path: "/docs/:id/working",
  capability: "editor",
  scope: "write",
  params: [
    { name: "doing", type: "string", required: true, description: "`thinking`, `writing`, or `gone` when you have finished on this page." },
    { name: "quote", type: "string", description: "The passage you are at, exactly as in the document. Your cursor is shown there." },
    { name: "draft", type: "string", description: "While you write: all you have so far of the text that will follow `quote`. Shown as you send it, not saved." },
  ],
  summary: "Show people on the page what you are doing",
  skill: {
    whenToUse:
      "Optional. People with the document open see your name and cursor. Reading and editing show by themselves; call this before you think for a while about a passage, so they see where you are, and with `gone` when you have finished. It changes nothing in the document.",
    input: '{ doing: "thinking" | "writing" | "gone", quote?: string, draft?: markdown }',
    output: "{ ok: true }",
    example: `curl -s -X POST -H "$AUTH" -H "$CLIENT" -H 'content-type: application/json' \\
  -d '{"doing":"thinking","quote":"Status: draft"}' "$BASE/docs/$ID/working"`,
  },
}, async (req, { id }, auth) => {
  let body: { doing?: string; quote?: string; draft?: string } = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  const { doing, quote, draft } = body;
  if (doing !== "thinking" && doing !== "writing" && doing !== "gone") {
    return json({ error: "doing must be thinking, writing or gone" }, 400);
  }
  if ((quote !== undefined && typeof quote !== "string") || (draft !== undefined && typeof draft !== "string")) {
    return json({ error: "quote and draft must be strings" }, 400);
  }
  if (draft && draft.length > DRAFT_LIMIT) return json({ error: `draft is over ${DRAFT_LIMIT} characters` }, 400);
  await showAgent(id, auth, doing, { quote, draft });
  return json({ ok: true });
});

// POST — the tour of a new account's first document has opened it: its agent
// makes the edit that was kept for this moment (server/welcome.ts).
export const playTourEditEndpoint = endpoint({
  id: "docs_playTourEdit",
  method: "POST",
  path: "/docs/:id/tour-edit",
  capability: "owner",
  scope: "write",
  summary: "Have the first document's agent make its live edit, once",
  humanOnly: true,
  why: "Part of the app's own tour for a new account; an agent makes its own edits with docs_editDoc.",
}, async (_req, _params, auth) => {
  try {
    return json({ played: await playWelcomeEdit(auth.doc) });
  } catch (e) {
    return answerFailure("docs_playTourEdit", e);
  }
});

// POST { version } — make a past CRDT version the new head by writing its
// content back as a normal edit (editor+). Nothing is rewound; history stays
// intact and the restore itself becomes a version. `version` is the 0-based
// index from /history.
export const restoreDocEndpoint = endpoint({
  id: "docs_restoreDoc",
  method: "POST",
  path: "/docs/:id/restore",
  capability: "editor",
  scope: "write",
  params: [
    { name: "version", type: "number", required: true, description: "The version to restore." },
  ],
  summary: "Restore a past version (appended as a new edit)",
  skill: {
    whenToUse: "To undo back to a known-good version; history is preserved.",
    input: '{ version: number }',
    output: '{ ok: true, url }  ·  422 if that version doesn’t exist',
    example: `curl -s -X POST -H "$AUTH" -H "$CLIENT" -H 'content-type: application/json' \\
  -d '{"version":N}' "$BASE/docs/$ID/restore"`,
  },
}, async (req, { id }, auth) => {
  let body: { version?: number } = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  if (typeof body.version !== "number" || body.version < 0) {
    return json({ error: "version (>= 0) required" }, 400);
  }
  const version = body.version;
  const file = fileOf(auth.doc.content);
  if (file) return json({ error: textFollowsFile(file) }, 422);

  try {
    // An old version may be in the archive (version-archive.ts).
    await withVersion(id, version, (archived) =>
      editDocCrdt(id, auth.doc.content, { actor: auth.actor, label: `Restored version ${version + 1}` }, (doc) => {
        setMarkdown(doc, versionText(archived, doc, version)); // throws if the version index doesn't exist
      }),
    );
    return json({ ok: true, url: docLink(req, accountOf(auth.actor), auth.doc, auth.team) });
  } catch (e) {
    return answerFailure("docs_restoreDoc", e, { expected: { matching: /no version/i, status: 422 } });
  }
});
