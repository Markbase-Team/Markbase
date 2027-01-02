import {
  isPrivate,
  KNOWLEDGE,
  PRIVATE_FOLDER,
  derivedDoc,
  docExcerpt,
  docToMarkdown,
  emptyDoc,
  emptyDocJson,
  getMarkdown,
  markdownToDoc,
  ownHistory,
  retitleLeadingH1,
  setMarkdown,
  accountOf,
  versionCount,
} from "@markbase/shared/docs";
import {
  adoptedFileActor,
  atLeast,
  revisionsAnswer,
  unconfirmedOf,
  createDocument,
  deleteDocumentGroup,
  fileWriterOf,
  ensureDefaultVault,
  indexPropertiesQuietly,
  getDocument,
  listDocumentsForUser,
  listSharedDocumentsForUser,
  listTabs,
  ownerDisplayName,
  oncePerDoc,
  personOf,
  pathFollowingTitle,
  readDocCrdt,
  removeMember,
  renameDocument,
  reviveForFile,
  setDocumentPath,
  setMemberPath,
  showAgent,
  editDocCrdt,
  getVault,
  hiddenFromTeam,
  isInVault,
  mayPlace,
  roomForDocument,
  teamDocs,
  type DocumentRow,
  type SharedDocumentListRow,
} from "../server";
import { folderOf, normalizePath } from "@markbase/shared/folders";
import { sharedDocPath } from "@markbase/shared/shared-vault";
import { logFailure } from "@markbase/shared/failure";
import { namedInWikiLinks } from "../server/linked-docs";
import { replacementFor } from "./conflicts";
import { endpoint, type AllowedOnDoc } from "./define";
import { docLink } from "./doc-link";
import { json } from "./respond";
import { vaultNamed } from "./vault-named";

/**
 * The shared list, as the Shared Vault daemon and the "Shared with me" tree
 * read it. Alongside the row: the caller's `capability` (the daemon writes a
 * viewer's file read-only), the `owner_name` the default layout is built from,
 * and a `path` that is the MEMBER's — their own filing, or
 * `<owner name>/<title>.md` until they move it. The owner's path travels as
 * `owner_path`: it is what their markdown's relative image links resolve
 * against, and it is nothing a member's folder should be shaped by.
 */
async function sharedListEntry(req: Request, userId: string, d: SharedDocumentListRow, withContent: boolean) {
  const ownerName = await ownerDisplayName(d.owner_id);
  return {
    id: d.id,
    title: d.title,
    url: docLink(req, userId, d),
    excerpt: docExcerpt(d.content_head),
    ...(withContent ? { content: d.content } : {}),
    path: d.member_path ?? sharedDocPath(ownerName, d.title),
    member_path: d.member_path,
    owner_path: d.path,
    owner_name: ownerName,
    capability: d.capability,
    has_crdt: d.has_crdt,
    vault_id: d.vault_id,
    version: d.version,
    owner_id: d.owner_id,
    created_at: d.created_at,
    updated_at: d.updated_at,
  };
}

// GET — list the docs the caller can see (owned + member of).
export const listDocsEndpoint = endpoint({
  id: "docs_listDocs",
  method: "GET",
  path: "/docs",
  capability: null,
  scope: "read",
  params: [
    { name: "scope", type: "string", description: "`shared`: only documents other people shared with you (each with your `capability` on it)." },
    { name: "vault", type: "string", description: "Only the documents in one of your vaults." },
  ],
  summary: "List your documents",
  skill: {
    whenToUse:
      "To find a document or see what you can access, and when the person mentions their notes, docs or workspace without naming one. `?scope=shared` lists what others shared with you, with your capability on each.",
    input: "?scope=shared · ?vault=<id> · (nothing: your own documents)",
    output: '{ docs: [{ id, title, url, excerpt, version, updated_at, capability? }] }',
    example: `curl -s -H "$AUTH" -H "$CLIENT" "$BASE/docs" | jq '.docs'`,
  },
}, async (req, _params, a) => {
  // ?vault=<id> scopes the list to one vault (the daemon syncs a single
  // vault to a single folder). Omitted = everything the caller can see.
  const params = new URL(req.url).searchParams;
  const vaultId = params.get("vault") ?? undefined;
  // ?scope=shared lists only docs shared WITH the caller (member, not
  // owner) — ones that live in someone else's vault and so never appear in
  // a vault-scoped list. It's the data behind the "Shared with me" view.
  const scope = params.get("scope");
  // ?content=1 includes each doc's markdown. Opt-in because only the vault
  // daemon needs it — to seed a document the cloud has no CRDT for yet (one
  // created through this very endpoint, whose content lives in the row).
  // Every other caller wants a lean list, and the list query only selects
  // `content` when it's asked for (the bodies dwarf the rest of the row).
  const withContent = params.get("content") === "1";
  if (scope === "shared") {
    const shared = await listSharedDocumentsForUser(a.actor.userId, withContent);
    return json({ docs: await Promise.all(shared.map((d) => sharedListEntry(req, a.actor.userId, d, withContent))) });
  }
  const docs = await listDocumentsForUser(a.actor.userId, vaultId, withContent);
  const team = await teamDocs(a.actor.userId, docs);
  return json({
    docs: docs.map((d) => ({
      id: d.id,
      title: d.title,
      url: docLink(req, a.actor.userId, d, team.has(d.id)),
      // Always sent: a line of prose from the kilobyte of content the
      // list already selects, and the sidebar is this endpoint's main reader.
      excerpt: docExcerpt(d.content_head),
      ...(withContent ? { content: d.content } : {}),
      // The vault reads this to place the file in its folder; null = root.
      path: d.path,
      vault_id: d.vault_id,
      version: d.version,
      owner_id: d.owner_id,
      created_at: d.created_at,
      updated_at: d.updated_at,
    })),
  });
});

// POST — create a doc, optionally seeded with markdown `content`.
export const createDocEndpoint = endpoint({
  id: "docs_createDoc",
  method: "POST",
  path: "/docs",
  capability: null,
  scope: "write",
  params: [
    { name: "title", type: "string", description: "Document title." },
    { name: "content", type: "string", description: "Initial markdown for the first version." },
    {
      name: "vault_id",
      type: "string",
      required: false,
      description: `One of your vaults to create it in; omitted, your default vault. In a team's vault, give a path under ${KNOWLEDGE}/ to share it with the team; anywhere else only you can open it. A vault you are not in is refused (403).`,
    },
    {
      name: "path",
      type: "string",
      required: false,
      description: `Where to file it in the vault, e.g. ${KNOWLEDGE}/Plan.md.`,
    },
  ],
  summary: "Create a document",
  skill: {
    whenToUse:
      "To start a new document, and to keep what the person will come back to: a plan, a spec, a PRD, meeting notes or a decision worked out in the conversation (offer first unless they asked you to save it). Seed the first version with `content` markdown; edit it afterwards with /edits.",
    input: '{ title?: string, content?: markdown }',
    output: '{ doc: { id, title, url, version, … } }',
    example: `curl -s -X POST -H "$AUTH" -H "$CLIENT" -H 'content-type: application/json' \\
  -d '{"title":"My doc","content":"# My doc\\n"}' "$BASE/docs"`,
  },
}, async (req, _params, a) => {
  let body: {
    title?: string;
    content?: string;
    path?: string;
    vault_id?: string;
    /** This file was found in a vault folder — it may be one we had. */
    adopt?: boolean;
    /**
     * With `adopt`: who wrote the file, as the sync daemon knows it from the
     * agents' hooks — `{ agent: "claude" }`, or `{ agent: null }` for the
     * person. Credits the first version; see adoptedFileActor.
     */
    written_by?: { agent?: string | null } | null;
    /**
     * Only ask whether it could be created, and create nothing: an import
     * uploads a file's pictures first, and should not for a document there is
     * no room for.
     */
    check?: boolean;
  } = {};
  try {
    body = await req.json();
  } catch {
    // empty body is fine — creates a blank doc
  }

  if (body.vault_id) {
    const vault = await vaultNamed(body.vault_id, a.actor.userId);
    if ("error" in vault) return vault.error;
    body.vault_id = vault.id;
  }
  // The vault the document goes into must be one the caller is in. Checked before
  // anything else — before the revive lookup, which reads that vault's trash,
  // and before the insert — because the row's owner_id comes from the caller
  // while its vault_id comes from the body, and nothing else ties the two
  // together. Without this a daemon running under the wrong account's key
  // created 116 documents inside another account's vaults (see
  // userOwnsVault). In a team's vault it is the caller's alone until it is in
  // Knowledge. A vault that does not exist reads the same as someone
  // else's: either way it is not a place this caller may create in.
  if (body.vault_id && !(await isInVault(body.vault_id, a.actor.userId))) {
    return json({ error: "You don't own that vault." }, 403);
  }
  if (body.vault_id && !(await mayPlace(body.vault_id, body.path, a.actor.userId))) return json({ error: EDITORS_SHARE }, 403);

  // A file appearing in a vault is not always a new document. It can be one
  // that left and came back — a git branch switch is the ordinary case —
  // and creating it afresh would strand its comments, its share links and
  // its history on an id nothing points at any more. Only for adoption: a
  // document created through the app is new by definition.
  if (body.adopt && body.vault_id && body.path) {
    const revived = await reviveForFile({
      vaultId: body.vault_id,
      ownerId: a.actor.userId,
      path: body.path,
      content: body.content ?? "",
    });
    if (revived === "dream") return json({ error: "The dream removed this page. Its file is only on this computer now." }, 410);
    if (revived) return json({ doc: { ...(viaMcp(req) ? forAgent(revived.doc) : revived.doc), url: docLink(req, a.actor.userId, revived.doc) }, revived: revived.by }, 200);
  }

  const doc = body.content?.trim() ? markdownToDoc(body.content) : emptyDoc();
  // The seed is the creator's: the first version says so. A file the sync
  // daemon adopts was written by whoever its hook says (or the person), not
  // by the daemon that carried it up.
  const writer = body.adopt ? fileWriterOf(body.written_by) : null;
  const by = writer
    ? adoptedFileActor(a.actor, writer, a.actor.agent?.owner ?? (await ownerDisplayName(a.actor.userId)))
    : a.actor;
  // Every document must live in a vault or it syncs to no folder at all.
  const vaultId = body.vault_id ?? (await ensureDefaultVault(a.actor.userId)).id;
  const content = docToMarkdown(doc);
  const notice = await roomForDocument(req.headers, vaultId, a.actor.userId, content);
  if (body.check) return json({ fits: true });
  const created = await createDocument({
    title: body.title,
    content,
    owner_id: a.actor.userId,
    by,
    // A file adopted from a vault folder keeps its path, so it stays put on
    // the next sync instead of being pulled back to the root.
    path: body.path,
    vault_id: vaultId,
  });
  // A document can be born with front matter; its properties are indexed from
  // the first version, not the first edit.
  await indexPropertiesQuietly(created.id, created.content);
  // An agent's app cuts a long answer short (see forAgent): the text is what
  // it created, and the editor's copies are not worth losing the card over.
  return json({ doc: { ...(viaMcp(req) ? forAgent(created) : created), url: docLink(req, a.actor.userId, created) }, ...(notice && { notice }) }, 201);
});

// The same for everyone who reads the document at once (readDocCrdt).
const docJsonOf = oncePerDoc(derivedDoc);
const historyOf = oncePerDoc(ownHistory);

// GET — the document: its markdown and the editor's first frame (doc_json),
// both derived from the CRDT, and the caller's capability.
export const readDocEndpoint = endpoint({
  id: "docs_readDoc",
  method: "GET",
  path: "/docs/:id",
  capability: "viewer",
  scope: "read",
  summary: "Read one document (markdown + current version)",
  skill: {
    whenToUse:
      "Always read before you edit — you quote from the current text. Every edit, yours included, takes effect at once and stays a revision until someone accepts or rejects it: `revisions` says what changed, when and by whom, without what the person you work for typed themselves; `content` is the text as it stands. When there is `unconfirmed`, ask the person about that text before you rely on it. When there is `out_of_date`, the whole document was replaced: read the one it names instead.",
    input: "",
    output: '{ out_of_date?: { note, reason, replaced_by: { id, title, url } }, doc: { id, title, url, content: markdown, version }, revisions: [{ id, kind: added | changed | format | removed, was, now, at, by: [{ name, agent }], edits }], tracking, revisions_base, unconfirmed?: { note, passages? }, links?: [{ name, id, title, url }] for the documents its [[name]] links open, capability }',
    example: `curl -s -H "$AUTH" -H "$CLIENT" "$BASE/docs/$ID" | jq -r '.doc.content'`,
  },
}, async (req, { id }, auth) => {
  // `?derive=0` — answer WITHOUT opening the CRDT.
  //
  // Deriving means loading the snapshot, restoring a Y.Doc, and projecting
  // it to markdown + doc_json. Agents and the CLI need exactly that: it's
  // the only way they see current content. The browser editor does not — it
  // loads the same snapshot itself and overwrites whatever we send the
  // moment it binds — so for that caller this is a slow round trip whose
  // result is discarded.
  //
  // What it still gets is the row's own `content`, which costs nothing (it
  // came with the row) and is the one thing the editor genuinely needs from
  // us: the seed for a document whose cloud CRDT is still empty. In exactly
  // that case the row IS the truth. `doc_json` comes back as an empty
  // document: the editor paints the CRDT once it binds.
  const derive = new URL(req.url).searchParams.get("derive") !== "0";
  const canReview = atLeast(auth.capability, "editor");
  const forAnAgent = viaMcp(req) || auth.actor.kind === "agent";
  const viewer = await personOf(auth.actor);

  // An agent's read is counted for the document's "Read by agents" tally with
  // no line here: every call to this endpoint is recorded as it is answered
  // (user analytics), and the tally is worked out from that record.
  const [tabs, derived, outOfDate] = await Promise.all([
    listTabs(auth.doc.tab_group_id),
    derive
      ? readDocCrdt(id, auth.doc.content, (doc) => ({
          content: getMarkdown(doc),
          doc_json: docJsonOf(doc),
          // The newest version, by the index docs_docAt and docs_restoreDoc take.
          // The row's own `version` is from before history was in the CRDT: always 0.
          version: Math.max(versionCount(doc) - 1, 0),
          // Track changes: what is not accepted yet, and who did it. For
          // those who can edit; a viewer reads the text as it stands, and
          // their agent is told which of it nobody has confirmed.
          review: canReview || forAnAgent ? revisionsAnswer(doc, viewer, historyOf(doc)) : null,
        }))
      : Promise.resolve({
          content: auth.doc.content,
          doc_json: emptyDocJson(),
          version: auth.doc.version,
          review: null,
        }),
    // Whoever has the page open sees the agent arrive, before it changes anything.
    derive && forAnAgent ? replacedQuietly(req, auth) : null,
    derive && showAgent(id, auth, "reading"),
  ]);
  const unconfirmed = derived.review && forAnAgent ? unconfirmedOf(derived.review.revisions, canReview) : null;
  const review = {
    ...(outOfDate && { out_of_date: outOfDate }),
    ...(unconfirmed && { unconfirmed }),
    ...(derived.review && canReview && { revisions: derived.review.revisions, tracking: derived.review.tracking, revisions_base: derived.review.base }),
  };

  const url = docLink(req, accountOf(auth.actor), auth.doc, auth.team);
  if (viaMcp(req)) {
    // The note about unconfirmed text is first: an app may cut a long answer short.
    const links = await linksForAgent(req, auth, derived.content);
    return json({ ...review, doc: { ...forAgent({ ...auth.doc, content: derived.content, version: derived.version }), url }, ...(links.length > 0 && { links }), capability: auth.capability, tabs });
  }
  return json({
    doc: { ...auth.doc, url, content: derived.content, version: derived.version, doc_json: derived.doc_json },
    ...review,
    capability: auth.capability,
    tabs,
  });
});

/** What replaced a document, for an agent about to rely on it. The document can still be read when this cannot. */
async function replacedQuietly(req: Request, auth: AllowedOnDoc) {
  try {
    return await replacementFor(req, auth);
  } catch (e) {
    logFailure("docs_readDoc out of date", e);
    return null;
  }
}

/** Where a document's `[[wiki links]]` open, for an agent and the card its app draws. Without them it can still be read. */
async function linksForAgent(req: Request, auth: AllowedOnDoc, content: string) {
  // A guest on a share link sees one document, not its vault.
  const userId = accountOf(auth.actor);
  if (!userId) return [];
  const named = await namedInWikiLinks(content, auth.doc.vault_id, userId).catch((e) => {
    logFailure("docs_readDoc: the documents its links name", e);
    return [];
  });
  return named.map((l) => ({ ...l, url: docLink(req, userId, { ...auth.doc, id: l.id }, auth.team) }));
}

/**
 * A document row as an agent gets it: without the editor's copies — doc_json,
 * what the browser paints first, and base_doc, the merge base — or
 * content_head, the list's preview. Each is several times the markdown's size
 * and the text itself is in `content`. (content_head is a column the row type
 * does not name; rows read with it carry it.)
 */
/**
 * Is this request an MCP tool call? Both MCP servers say so: they mark every
 * call (X-MCP-Request), and forward the client's name (X-MCP-Client) when it
 * gave one. The browser, the desktop app and the sync daemon send neither.
 * (Not an x-markbase-* header: the gate strips that namespace, which is its
 * own, before a handler sees the request.)
 */
export function viaMcp(req: Request): boolean {
  return req.headers.get("x-mcp-request") === "1" || req.headers.has("x-mcp-client");
}

/**
 * A document as an agent gets it: its text and its facts, without the
 * editor's copy. doc_json (what the browser paints first) is several times the
 * size of the markdown: an agent reading a 7 KB document received 130 KB, its
 * app cut the answer short, and the card drawn from it could not be read. The
 * same card draws a document just created, so create answers the same way.
 * content_head (the list's preview) goes too: the whole text is right there.
 */
function forAgent(doc: DocumentRow): DocumentRow {
  // content_head is a column the row type does not name; the row read with it.
  const stored: DocumentRow & { content_head?: string } = doc;
  const { content_head: _head, ...row } = stored;
  return row;
}

/**
 * What an agent's tool is told when it would take a document out of Private,
 * where the dream reads it and, in a team's vault, the team does. Moving in
 * only keeps more private. The sync daemon carries a move made on disk,
 * whoever made it.
 */
export const PERSON_MOVES = `Only a person can move a document out of ${PRIVATE_FOLDER}. Ask them to do it in Markbase.`;

/** What a teammate is told who would take a document from the team. */
const OWNER_FILES = "Only the document's owner can move it to another folder.";
/** Someone who may not edit what a team's vault shares cannot add to it either. */
export const EDITORS_SHARE = `You can't add to ${KNOWLEDGE} in this vault. Ask its owner for edit access.`;
const AUTHOR_HIDES = `Only the person who wrote a document can move it out of Knowledge: nobody else could open it after that. Ask them, or make a copy.`;

// PATCH — rename (editors+).
export const renameDocEndpoint = endpoint({
  id: "docs_renameDoc",
  method: "PATCH",
  path: "/docs/:id",
  capability: "editor",
  scope: "write",
  params: [
    { name: "title", type: "string", required: true, description: "New title." },
  ],
  summary: "Rename a document",
}, async (req, { id }, auth) => {
  let body: { title?: string; path?: string | null; syncHeading?: boolean } = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }

  const hasTitle =
    typeof body.title === "string" && body.title.trim().length > 0;
  // `path` moves the doc within the vault (a folder rename/move lands
  // here); null puts it back at the root. Distinct from absent, which means
  // "leave it".
  const hasPath = body.path === null || typeof body.path === "string";
  if (!hasTitle && !hasPath) {
    return json({ error: "title or path is required" }, 400);
  }
  const path = typeof body.path === "string" ? normalizePath(body.path.trim()) || null : null;
  if (hasPath) {
    const kind = (auth.doc.vault_id && (await getVault(auth.doc.vault_id))?.kind) || "personal";
    // Shared by itself, a document is still filed in its owner's vault, where the
    // folder says who else can open it and which file an image's name means.
    if (accountOf(auth.actor) !== auth.doc.owner_id && !auth.team && folderOf(path ?? "") !== folderOf(auth.doc.path ?? "")) return json({ error: OWNER_FILES }, 403);
    if (viaMcp(req) && isPrivate(auth.doc.path, kind) && !isPrivate(path, kind)) return json({ error: PERSON_MOVES }, 403);
    if (kind === "team" && accountOf(auth.actor) !== auth.doc.owner_id && hiddenFromTeam(auth.doc, path) && !hiddenFromTeam(auth.doc, auth.doc.path)) return json({ error: AUTHOR_HIDES }, 403);
    if (auth.doc.vault_id && isPrivate(auth.doc.path, kind) && !(await mayPlace(auth.doc.vault_id, path, auth.doc.owner_id))) return json({ error: EDITORS_SHARE }, 403);
  }

  if (hasTitle) {
    const title = (body.title as string).trim();
    await renameDocument(id, title);
    // A rename made deliberately (the sidebar's pencil) reaches the document's
    // leading h1, so the title on the left and the heading on the right agree.
    // Only on request: the editor's own heading→title rename must NOT write
    // the heading back, or a title that was stale by the time it arrived would
    // overwrite what the person went on typing.
    if (body.syncHeading === true) {
      await editDocCrdt(id, auth.doc.content, { actor: auth.actor }, (doc) => {
        const markdown = getMarkdown(doc);
        const next = retitleLeadingH1(markdown, title);
        if (next !== markdown) setMarkdown(doc, next);
      });
    }
    // Cloud-first "rename renames the file": the path (hence the filename on
    // disk, via the vault daemon) follows the title, keeping the doc in its
    // folder — unless the caller ALSO sent an explicit path, which is a move
    // and wins.
    if (!hasPath) {
      const doc = await getDocument(id);
      await setDocumentPath(id, pathFollowingTitle(doc?.path ?? null, title));
    }
  }
  if (hasPath) await setDocumentPath(id, path);
  return json({ ok: true, url: docLink(req, accountOf(auth.actor), auth.doc, auth.team) });
});

// DELETE — owner only. Deletes the whole logical document (every tab in its
// group).
export const deleteDocEndpoint = endpoint({
  id: "docs_deleteDoc",
  method: "DELETE",
  path: "/docs/:id",
  capability: "owner",
  scope: "write",
  summary: "Delete a whole document (all its tabs)",
  destructive: true,
}, async (_req, { id }) => {
  await deleteDocumentGroup(id);
  return json({ ok: true });
});

/**
 * The caller's own membership of a document: how THEY file it, and whether
 * they keep it at all. Both are the member's business alone — the owner's
 * document is untouched — which is why they live beside the document's
 * endpoints rather than inside PATCH / DELETE /docs/:id, where the same verbs
 * mean "move the owner's file" and "trash the document".
 *
 * Viewer suffices: any member may file or leave a share. The owner has no
 * membership to speak of, and a capped key is still the owner's key — so the
 * owner is told so rather than quietly matched to nothing.
 */
// PATCH { path } — where this document sits in the caller's Shared Vault.
// A string moves it; null returns it to the default layout.
// A member's own membership of a shared document — the Shared Vault's
// plumbing (docs/shared-vault.md). Where the member files the document in
// THEIR folder, and leaving the share. Viewer: any member may do both. The
// owner is refused by the handler, having no membership. Not for agents: a
// folder layout is a person's, and leaving a share is not an edit.
export const setMemberPathEndpoint = endpoint({
  id: "docs_setMemberPath",
  method: "PATCH",
  path: "/docs/:id/membership",
  capability: "viewer",
  scope: "write",
  params: [
    { name: "path", type: "string", description: "Where the document sits in your Shared Vault; null for the default layout." },
  ],
  summary: "File a shared document in your Shared Vault",
  humanOnly: true,
  why: "A folder layout is a person's own.",
}, async (req, { id }, auth) => {
  const member = accountOf(auth.actor);
  if (member === null || auth.doc.owner_id === member) {
    return json({ error: "You own this document; move it with PATCH /docs/:id instead." }, 400);
  }

  let body: { path?: string | null } = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  if (body.path !== null && typeof body.path !== "string") {
    return json({ error: "path (string or null) is required" }, 400);
  }
  const next = typeof body.path === "string" ? normalizePath(body.path) : null;
  const ok = await setMemberPath(id, member, next && next.length > 0 ? next : null);
  if (!ok) return json({ error: "Document not found." }, 404);
  return json({ ok: true, path: next });
});

// DELETE — leave the share. The document stays exactly as it was for the
// owner and every other member.
export const leaveShareEndpoint = endpoint({
  id: "docs_leaveShare",
  method: "DELETE",
  path: "/docs/:id/membership",
  capability: "viewer",
  scope: "write",
  summary: "Leave a document someone shared with you",
  humanOnly: true,
  why: "Leaving a share is the person's decision, not an edit.",
}, async (_req, { id }, auth) => {
  const member = accountOf(auth.actor);
  if (member === null || auth.doc.owner_id === member) {
    return json({ error: "You own this document; delete it with DELETE /docs/:id instead." }, 400);
  }
  const ok = await removeMember(id, member);
  if (!ok) return json({ error: "Document not found." }, 404);
  return json({ ok: true });
});
