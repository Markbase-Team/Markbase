import { answerFailure, thrownMessage } from "@markbase/shared/failure";
import { callerFromHeaders } from "@markbase/shared/auth";
import { accountOf, base64ToBytes, bytesToBase64, getMarkdown, restore } from "@markbase/shared/docs";
import {
  broadcastCrdt,
  indexPropertiesQuietly,
  listCrdtChanges,
  loadCrdtSnapshot,
  mirrorDocContent,
  saveCrdtSnapshot,
} from "../server";
import { endpoint } from "./define";
import { json } from "./respond";

// A document's CRDT state, over the API (security lockdown stage 2).
//
// These are the editor's plumbing, not the agent's: an agent edits through
// /edits and reads through GET /docs/:id, which derive from this same state.
// Every client that used to read and write docs.doc_crdt directly — the vault
// daemon, the desktop app, the browser — now comes through here, so that the
// capability check every other document endpoint makes applies to the one
// thing those endpoints were ultimately protecting.

/** The largest snapshot accepted, in base64 characters (~6 MB of state). */
const MAX_STATE_CHARS = 8 * 1024 * 1024;

// GET — the snapshot (viewer+). `?after=<version>` answers `unchanged` with
// no state when the caller already holds that version or newer: a poller's
// cheap "anything new?".
// The document's CRDT state — the editor's and the vault daemon's plumbing
// (security lockdown stage 2). The capability each one requires is what the
// API has always required of the operation it stands for: a viewer may read
// the document, an editor may change it. Agents never see these; they edit
// through /edits, which lands in this same state.
export const readCrdtEndpoint = endpoint({
  id: "docs_readCrdt",
  method: "GET",
  path: "/docs/:id/crdt",
  capability: "viewer",
  scope: "read",
  summary: "The document's CRDT snapshot",
  humanOnly: true,
  why: "The editor's and the sync daemon's transport. An agent edits through /edits, which lands in the same state.",
}, async (req, { id }) => {
  const after = new URL(req.url).searchParams.get("after");
  const snap = await loadCrdtSnapshot(id);
  if (!snap) return json({ state: null, version: 0 });
  if (after !== null && Number(after) >= snap.version) {
    return json({ version: snap.version, unchanged: true });
  }
  return json({ state: bytesToBase64(snap.state), version: snap.version });
});

// POST { state } — merge the caller's snapshot into the stored one (editor+).
// What the merge added is broadcast to the document's live channel, so a
// browser with the document open sees a daemon's edit without polling.
export const writeCrdtEndpoint = endpoint({
  id: "docs_writeCrdt",
  method: "POST",
  path: "/docs/:id/crdt",
  capability: "editor",
  scope: "write",
  summary: "Merge a CRDT snapshot into the document",
  humanOnly: true,
  why: "The editor's and the sync daemon's transport. An agent edits through /edits, which lands in the same state.",
}, async (req, { id }, a) => {
  let body: { state?: string; images?: string[] } = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  if (typeof body.state !== "string" || body.state.length === 0) {
    return json({ error: "state (base64) is required" }, 400);
  }
  if (body.state.length > MAX_STATE_CHARS) {
    return json({ error: "state is too large" }, 413);
  }
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(body.state);
  } catch {
    return json({ error: "state is not base64" }, 400);
  }

  let saved;
  try {
    // Only a browser hears other people's edits before they are saved, so only
    // it has to say which images are its own person's. A key's client (the
    // daemon, the desktop app) holds nobody's edits but its own and the server's.
    const live = Array.isArray(body.images) && callerFromHeaders(req.headers)?.via === "session";
    saved = await saveCrdtSnapshot(id, bytes, { account: accountOf(a.actor), ...(live ? { images: body.images } : {}) });
  } catch (e) {
    // mergeSnapshot refuses bytes that are not a Yjs update. Everything else
    // — the cloud failing past the retry policy, a race lost six times — is
    // the server's fault, and said so.
    const message = thrownMessage(e);
    if (/lost the race|snapshot for/.test(message)) return answerFailure("docs_writeCrdt", e, { kind: "busy" });
    return json({ error: `state is not a Yjs update: ${message}` }, 400);
  }
  if (saved.changed && saved.delta) await broadcastCrdt(id, saved.delta);
  if (saved.changed) {
    // The editor and the sync daemon save here, not through editDocCrdt, so
    // this is where their text reaches the row's copies of it and their front
    // matter reaches the property index. One restore serves every copy
    // derived from the merged markdown; unchanged front matter (nearly every
    // save while someone types) costs the index one comparison.
    const markdown = markdownOf(id, saved.state);
    if (markdown !== null) {
      await mirrorMarkdownQuietly(id, markdown, a.doc.content);
      await indexPropertiesQuietly(id, markdown);
    }
  }
  return json({ version: saved.version });
});

/** The merged state's markdown, or null (logged) if it cannot be derived. */
function markdownOf(id: string, state: Uint8Array): string | null {
  try {
    const doc = restore(state);
    try {
      return getMarkdown(doc);
    } finally {
      doc.destroy();
    }
  } catch (err) {
    console.warn(`[crdt] deriving markdown for ${id}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

/**
 * Bring the row's searchable copy of the markdown (`docs.documents.content`,
 * and with it `content_head`) up to the merged state, for search and the
 * sidebar preview.
 *
 * `stored` is the row's content as the access check loaded it, before this
 * save: when the merged markdown equals it (a save that only touched
 * comments, or re-sent what was already there) nothing is written. A failure
 * is logged, not thrown: the snapshot is saved and is the truth; the row is a
 * copy the next save refreshes.
 */
async function mirrorMarkdownQuietly(id: string, markdown: string, stored: string | null): Promise<void> {
  if (markdown === stored) return;
  try {
    await mirrorDocContent(id, markdown);
  } catch (err) {
    console.warn(`[crdt] mirroring content for ${id}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// GET ?since=<cursor>&vault=<id> | &scope=shared — which of the caller's
// documents have a newer snapshot. `vault` is one of their own vaults;
// `scope=shared` is the documents shared with them (their Shared Vault). One
// or the other: a folder holds one or the other. Account-level: a share-link
// guest is nobody here and polls its one document instead.
export const crdtChangesEndpoint = endpoint({
  id: "docs_crdtChanges",
  method: "GET",
  path: "/docs/crdt/changes",
  capability: null,
  scope: "read",
  params: [
    { name: "since", type: "string", required: false, description: "The cursor the last answer returned; absent = establish one." },
    { name: "vault", type: "string", required: false, description: "One of your own vaults. Shared documents live in their owner's vault, so they are not in it." },
    { name: "scope", type: "string", required: false, description: "`shared`: the documents shared with you, whichever vault they sit in. Exclusive with vault." },
  ],
  summary: "Which of your documents' snapshots changed since a cursor",
  humanOnly: true,
  why: "The editor's and the sync daemon's transport. An agent edits through /edits, which lands in the same state.",
}, async (req, _params, a) => {
  const params = new URL(req.url).searchParams;
  const since = params.get("since");
  const vault = params.get("vault") ?? undefined;
  const scope = params.get("scope");
  if (scope !== null && scope !== "shared") {
    return json({ error: "scope must be `shared` or absent" }, 400);
  }
  if (scope === "shared" && vault) {
    return json({ error: "scope=shared and vault are exclusive" }, 400);
  }
  try {
    return json(await listCrdtChanges(a.actor.userId, since, scope === "shared" ? "shared" : { vaultId: vault }));
  } catch (e) {
    return answerFailure("docs_crdtChanges", e, { kind: "busy", expected: { matching: /ISO timestamp/, status: 400 } });
  }
});
