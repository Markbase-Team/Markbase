# Collaborative documents — agent-editable docs

`@markbase/docs` is the engine behind "Google Docs for markdown": documents that
humans and AI agents edit together, in real time, with attribution, comments,
version history and shareable review links.

The package follows the feature shape (`handlers/`, `server/`, `ui/`); the HTTP
surface is mounted under `apps/web/src/app/api/v1/docs`, generated from the
endpoint definitions in `src/handlers` (see `docs/adding-an-endpoint.md`).

---

## Design in one page

**1. The CRDT is the document.** Each document's text, its version history and
its comment anchors live in one Yjs document, stored as a snapshot in
`docs.doc_crdt` and broadcast live over Realtime (`crdt:<doc_id>`). The browser
editor, the desktop app and the vault sync daemon all bind to it through
`GET`/`POST /docs/:id/crdt`; an agent edits it through `/edits`. Concurrent
edits merge — there is no version compare-and-set and no `409` on edit.

**2. The row keeps copies, for queries.** `docs.documents.content` is the
markdown of the merged CRDT, kept so Postgres can search it
(`searchDocuments`) and show the sidebar's preview (`content_head`, a generated
column over it). Every write path refreshes it: `editDocCrdt` for API edits,
`writeCrdtEndpoint` for editor and daemon saves. It is also the seed for a
document that has a row but no CRDT yet (one created through `POST /docs` and
never opened) — the one case where the row is the truth.

**3. Agents edit by quoting, not by position.** `POST /docs/:id/edits` takes
`{ quote, insert }` — "replace the text matching `quote` with `insert`". The
server resolves the quote against the current text (`applyAnchoredEdit`) and
applies it to the same CRDT the people are typing into. Positions are the
server's problem, not the agent's.

**4. Versions are checkpoints in the CRDT.** History, `at`, `diff`, restore and
publishing's pinned version all read the version list kept inside the Y.Doc
(`@markbase/shared/docs` `versions.ts`). Each version is credited to the person
or agent whose change it records.

**5. Capabilities, inherited.** Access is a capability, highest-wins:
`owner > editor > commenter > viewer`. A signed-in user gets their membership
capability. **An agent acts as its API key's owner and inherits that user's
capability on the doc**, capped by the key's own ceiling. A guest with a
share-link token gets the link's capability with no account.

---

## Data model (`docs` schema)

| table | purpose |
|---|---|
| `documents` | one row per doc: `title`, `path`, `vault_id`, `owner_id`, tabs (`tab_group_id`, `position`), publishing, and the searchable `content` copy (+ `content_head`) |
| `doc_crdt` | the Yjs snapshot (`state`) and its `version`, bumped on every changed save; the change feed (`crdt_changes`) reads its `updated_at` |
| `comments` | comments, anchored to quoted text, threaded via `parent_id`, `resolved` |
| `members` | per-user capability grants |
| `links` | share links: `token`, `mode` (member/guest), `capability` |
| `vaults` | the folders documents live in, one per mounted vault |
| `assets` | images and files referenced from documents |

---

## HTTP API

The endpoint reference is generated, so it cannot drift from the code:

- `skills/markbase/SKILL.md` — every endpoint an agent may call, with its
  capability, parameters and examples.
- `packages/shared/src/docs/endpoints.generated.ts` — every endpoint, including
  the human-only transport (`/crdt`, `/crdt/changes`, tabs, assets).

Authentication is the platform's: an API key (`Authorization: Bearer <key>`),
a signed-in session, or for guests a share token (`X-Share-Token`). Errors are
`{ "error": "<message>" }` with an HTTP status.

---

## Headless helpers (`@markbase/shared/docs`)

- `markdownToDoc` / `docToMarkdown` / `emptyDoc` / `deriveTitle` — markdown ⇄ ProseMirror.
- `docExtensions` / `docSchema` — the shared TipTap schema (client editor + server).
- `restore` / `snapshot` / `getMarkdown` / `setMarkdown` — CRDT snapshots and text.
- `applyAnchoredEdit` / `anchoredEditToSteps` — resolve a `{ quote, insert }` edit.
- `diffSegments` — the word-level diff behind `/diff`.
- `@markbase/docs/server` — persistence and the write seam (`editDocCrdt`,
  `saveCrdtSnapshot`), comments, links, members, capabilities, publishing.
