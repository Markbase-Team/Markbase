import { answerFailure } from "@markbase/shared/failure";
import { accountOf, applyAnchoredEdit, setMarkdown, versionText } from "@markbase/shared/docs";
import { editDocCrdt, withVersion } from "../server";
import { endpoint } from "./define";
import { docLink } from "./doc-link";
import { json } from "./respond";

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
      "Every change to an existing document. `quote` matches the rendered text (no markdown syntax — `ready`, not `**ready**`); `insert` is markdown whose structure is preserved (inline marks merge; headings/lists become real blocks). To add, quote an anchor line and repeat it at the start of `insert`.",
    input: '{ quote: string (rendered text), insert: markdown }',
    output: '{ ok: true, url }  ·  422 if the quote didn’t match',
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

  try {
    // The seam records the edit as a version in the actor's name, so /history
    // and "Who wrote it" see it even for a doc no browser has open.
    await editDocCrdt(id, auth.doc.content, { actor: auth.actor }, (doc) => {
      // Edit the markdown source where the quote can be found there, so the
      // rest of the document keeps the formatting it was written with. Only a
      // quote that exists solely in the rendered projection (across a hard
      // wrap or a block boundary) falls back to deriving and re-serializing —
      // which used to be the only path, and flattened tables on every agent
      // edit.
      applyAnchoredEdit(doc, { quote, insert });
    });
  } catch (e) {
    // A quote that no longer matches is a client error, not a server fault.
    return answerFailure("docs_editDoc", e, { expected: { matching: /anchor not found/i, status: 422 } });
  }
  return json({ ok: true, url: docLink(req, accountOf(auth.actor), auth.doc, auth.team) });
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
