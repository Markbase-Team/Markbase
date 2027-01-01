---
name: markbase
version: 0.9.5
description: Read and write Markbase collaborative markdown documents over the HTTP API — list/create docs, edit a passage by quoting it, comment, and read version history. Markbase: Automate your institutional knowledge. Use when the user shares a Markbase doc link (markbase.so/dashboard/documents/…) or asks to work with a Markbase document, or mentions MARKBASE_API_KEY.
---

# Markbase collaborative docs

Markbase docs are "Google Docs for markdown": humans and agents edit the same
documents in real time through one HTTP API. Every change is attributed and
versioned, and you edit through the *same* API a human's browser uses — so your
edits appear live in any open editor.

<!-- This file is GENERATED from SKILL.template.md + the endpoint registry.
     Edit the template or packages/docs/src/endpoints.ts, then regenerate. -->

## Setup

- **API base URL:** `https://markbase.so/api/v1` — the API root, **including `/api/v1`**
  (override with the `MARKBASE_API_BASE` env var, which must also include
  `/api/v1`). Paths below append to `$BASE` — do **not** add `/api/v1` again.
- **Auth:** send `Authorization: Bearer $MARKBASE_API_KEY` on every request.
  Create a key in the dashboard → API keys. **Never print the key.**
- **Say which tool you are:** send `X-MCP-Client: <tool>` on every request —
  `claude-code`, `codex` or `cursor`. Your edits are then credited as
  "Jessie's Claude" in the document's history and analytics; without it they
  read "Jessie's agent".

Every recipe below assumes:

```bash
BASE="${MARKBASE_API_BASE:-https://markbase.so/api/v1}"
AUTH="Authorization: Bearer $MARKBASE_API_KEY"
CLIENT="X-MCP-Client: claude-code"   # the tool you are: claude-code, codex, cursor
```

## Editing → always use `/edits`

Every change to a document goes through `POST /docs/:id/edits`. There is **no
whole-document replace endpoint** — you build up and change docs one passage at
a time, so edits stay minimal and never clobber concurrent work or history.

1. **Read** the current markdown — `GET /docs/:id` → `.doc.content`.
2. **Copy the exact passage** you want to change — its rendered text, minus any
   markdown syntax (`##`, `**`, `[]()`), verbatim (same words, punctuation,
   casing, whitespace).
3. **POST** `{"quote": "<that exact passage>", "insert": "<replacement>"}` to
   `/docs/:id/edits`. It replaces only the matched text and leaves the rest of
   the document — its history and other people's edits — untouched.

**Starting a document:** create it with `POST /docs` (optionally seeded with a
`content` markdown string for the first version). To fill in a doc that only has
a heading, quote the heading and insert the heading plus the body.

**Rewriting everything:** there's no bulk-replace shortcut — quote the entire
current `.doc.content` and insert the whole new document in one `/edits` call.

`quote` matches the document's **rendered text**, never markdown syntax — quote
`Summary` (not `## Summary`), `ready` (not `**ready**`), `PR #67` (not
`[PR #67](url)`). `insert` is **markdown**: inline markup (`**bold**`,
`[link](url)`) merges into the block, and block markup (headings, lists,
blockquotes, multiple paragraphs) is inserted as real structure. On read-back
`.doc.content` shows the markdown syntax back — but your next `quote` still uses
the rendered text (`ready`, `PR #67`), not what you inserted.

**Errors:** `422 Anchor not found` → your `quote` didn't match the current text
exactly; re-read the doc and copy it verbatim. `409 conflict` → someone edited
concurrently; re-read and re-apply. If you have a real question for the human,
**leave a comment** instead of guessing.

## Text nobody has confirmed

Every edit takes effect at once and stays marked until someone accepts or
rejects it, except to the person who typed it. When a document you read has some, the answer starts with
`unconfirmed`: a note, and which passages (`revisions`, or `passages` when you
may only view). Tell the person that text is unconfirmed and ask them before you
rely on it. If you can edit the document, accept or reject it as they say.

## Linking to a document

Every document an endpoint returns carries `url`, the link a person opens it
with. Give the person that link as it is; never build one from an id. It opens
for people who already have access. To let someone else in, create a share link.

## Endpoints

Each endpoint lists the **minimum role** it needs. Roles are ranked `owner > editor > commenter > viewer`, so any role at or above the one shown is allowed (an owner can do everything an editor can). `signed-in` = any authenticated caller with the right scope.

| Method & path | Role | Purpose |
| --- | --- | --- |
| `GET    $BASE/docs/search` | signed-in | Search your documents by title and text |
| `GET    $BASE/docs/:id/analytics` | viewer | Analytics (which agents read it and for whom, who wrote each line) |
| `GET    $BASE/docs/:id/at` | viewer | The document as of a version |
| `GET    $BASE/docs/:id/diff` | viewer | Word-level diff between two versions |
| `GET    $BASE/docs` | signed-in | List your documents |
| `POST   $BASE/docs` | signed-in | Create a document |
| `GET    $BASE/docs/:id` | viewer | Read one document (markdown + current version) |
| `PATCH  $BASE/docs/:id` | editor | Rename a document |
| `DELETE $BASE/docs/:id` | owner | Delete a whole document (all its tabs) |
| `POST   $BASE/docs/:id/edits` | editor | Edit a passage (quote → insert) — the only way to change a doc |
| `POST   $BASE/docs/:id/working` | editor | Show people on the page what you are doing |
| `POST   $BASE/docs/:id/restore` | editor | Restore a past version (appended as a new edit) |
| `GET    $BASE/docs/:id/comments` | viewer | List comments |
| `POST   $BASE/docs/:id/comments` | commenter | Comment on a passage / ask the human a question |
| `PATCH  $BASE/docs/:id/comments/:cid` | commenter | Resolve / unresolve a comment |
| `GET    $BASE/docs/:id/links` | owner | List share links |
| `POST   $BASE/docs/:id/links` | owner | Create a share link |
| `DELETE $BASE/docs/:id/links/:linkId` | owner | Revoke a share link |
| `GET    $BASE/docs/:id/publish` | owner | Whether a document is published, its public URL, and the versions to choose from |
| `POST   $BASE/docs/:id/publish` | owner | Publish a document to the web (anyone with the URL can read it) |
| `DELETE $BASE/docs/:id/publish` | owner | Take a published document offline |
| `GET    $BASE/vaults` | signed-in | List your vaults |
| `POST   $BASE/vaults` | editor | Create a vault |
| `GET    $BASE/vaults/:id` | signed-in | One of your vaults (404: gone; 403: somebody else's) |
| `GET    $BASE/vaults/:id/known` | signed-in | What a vault's connections have seen: its repository, the paths changes touched, the services incidents named |
| `PATCH  $BASE/vaults/:id` | editor | Rename a vault |
| `DELETE $BASE/vaults/:id` | owner | Delete a vault and every document in it |
| `POST   $BASE/vaults/convert` | editor | Make a folder inside a vault a vault of its own |
| `GET    $BASE/docs/start` | signed-in | Where to begin: your vaults, newest documents and things to try |
| `GET    $BASE/assets` | signed-in | List the images and files in a vault, or the ones a document links to |
| `GET    $BASE/docs/:id/status` | viewer | Status (core fields, warnings, trust, whether a review is due) |
| `POST   $BASE/docs/:id/verify` | editor | Confirm the current text is right, as you |
| `GET    $BASE/docs/:id/timeline` | viewer | Timeline: what happened to the document, who last checked it, what changed since |
| `POST   $BASE/docs/views` | signed-in | Save a view: a named way to find documents by their properties |
| `GET    $BASE/docs/views` | signed-in | List saved views |
| `GET    $BASE/docs/views/query` | signed-in | Query a view: documents found, sorted and grouped by their properties |
| `POST   $BASE/docs/:id/properties` | editor | Set one property (front matter field) of a document |
| `POST   $BASE/docs/views/update` | signed-in | Set properties on every document a view finds |
| `POST   $BASE/docs/webhooks` | signed-in | Create a webhook: GitHub or Grafana OnCall send events to a vault's timelines |
| `GET    $BASE/docs/webhooks` | signed-in | List the webhooks your vaults take events from |
| `POST   $BASE/docs/:id/revisions/accept` | editor | Accept revisions: keep the text, drop the mark |
| `POST   $BASE/docs/:id/revisions/reject` | editor | Reject revisions: put the accepted text back |
| `PUT    $BASE/docs/:id/tracking` | editor | Turn track changes on or off |
| `GET    $BASE/vaults/:id/runs` | signed-in | List the runs of a vault's dream, newest first |
| `GET    $BASE/vaults/:id/runs/:run` | signed-in | Read one run of a vault's dream: how far it is, or what it changed |
| `GET    $BASE/vaults/:id/findings` | signed-in | List a vault's findings: where its dream saw two documents disagree |
| `GET    $BASE/vaults/:id/pages` | signed-in | List a vault's pages: what its dream keeps about each subject |
| `GET    $BASE/vaults/:id/pages/:page` | signed-in | Read a vault's page: what its documents say about one subject, with sources |
| `POST   $BASE/vaults/:id/pages` | editor | Keep a good answer as one of a vault's pages, for the next person who asks |
| `GET    $BASE/docs/changes` | signed-in | Show the person what you changed, to accept or reject |
| `GET    $BASE/vaults/:id/trash` | owner | Your documents in a vault's trash, newest first |
| `POST   $BASE/docs/:id/untrash` | owner | Take a deleted document out of the trash |
| `GET    $BASE/me` | signed-in | Whose key this is: the owner's id and name, and the connection |
| `GET    $BASE/me/profile` | signed-in | The account's display name and sign-in name |

## How to use

### Search your documents by title and text
`GET /docs/search` · role: **signed-in** · scope: read

- **When:** When the person refers to earlier work, a project, a plan or a decision ("the dark mode PRD", "what we decided on pricing"), before answering from memory or asking them to paste it. Finds a document by what it says rather than listing them all and reading each. Read a hit with docs_readDoc before you rely on it: a snippet does not say whether its text is confirmed.
- **Input:** `?q=<words> · ?vault=<id> · ?scope=shared`
- **Output:** { hits: [{ id, title, url, snippet }] }

```bash
curl -s -H "$AUTH" -H "$CLIENT" "$BASE/docs/search?q=roadmap" | jq '.hits'
```

### Analytics (which agents read it and for whom, who wrote each line)
`GET /docs/:id/analytics` · role: **viewer** · scope: read

- **When:** To see which agents read a document and on whose behalf, or who wrote what is in it now — a person, or an agent and whose agent.
- **Output:** { reads: [{ agent, owner, count, lastAt, text }], credit: { lines, shares: [{ writer, text, lines }], ranges: [{ from, to, writer, text, preview }] } } — text is the writer in words ("Jessie's Claude"); writer.kind is agent, person, mixed or unrecorded; credit is null when the history cannot be read

```bash
curl -s -H "$AUTH" -H "$CLIENT" "$BASE/docs/$ID/analytics" | jq '.credit.shares'
```

### List your documents
`GET /docs` · role: **signed-in** · scope: read

- **When:** To find a document or see what you can access, and when the person mentions their notes, docs or workspace without naming one. `?scope=shared` lists what others shared with you, with your capability on each.
- **Input:** `?scope=shared · ?vault=<id> · (nothing: your own documents)`
- **Output:** { docs: [{ id, title, url, excerpt, version, updated_at, capability? }] }

```bash
curl -s -H "$AUTH" -H "$CLIENT" "$BASE/docs" | jq '.docs'
```

### Create a document
`POST /docs` · role: **signed-in** · scope: write

- **When:** To start a new document, and to keep what the person will come back to: a plan, a spec, a PRD, meeting notes or a decision worked out in the conversation (offer first unless they asked you to save it). Seed the first version with `content` markdown; edit it afterwards with /edits.
- **Input:** `{ title?: string, content?: markdown }`
- **Output:** { doc: { id, title, url, version, … } }

```bash
curl -s -X POST -H "$AUTH" -H "$CLIENT" -H 'content-type: application/json' \
  -d '{"title":"My doc","content":"# My doc\n"}' "$BASE/docs"
```

### Read one document (markdown + current version)
`GET /docs/:id` · role: **viewer** · scope: read

- **When:** Always read before you edit — you quote from the current text. Every edit, yours included, takes effect at once and stays a revision until someone accepts or rejects it: `revisions` says what changed, when and by whom, without what the person you work for typed themselves; `content` is the text as it stands. When there is `unconfirmed`, ask the person about that text before you rely on it. When there is `out_of_date`, the whole document was replaced: read the one it names instead.
- **Output:** { out_of_date?: { note, reason, replaced_by: { id, title, url } }, doc: { id, title, url, content: markdown, version }, revisions: [{ id, kind: added | changed | format | removed, was, now, at, by: [{ name, agent }], edits }], tracking, revisions_base, unconfirmed?: { note, passages? }, links?: [{ name, id, title, url }] for the documents its [[name]] links open, capability }

```bash
curl -s -H "$AUTH" -H "$CLIENT" "$BASE/docs/$ID" | jq -r '.doc.content'
```

### Edit a passage (quote → insert) — the only way to change a doc
`POST /docs/:id/edits` · role: **editor** · scope: write

- **When:** Every change to an existing document. `quote` matches the rendered text (no markdown syntax — `ready`, not `**ready**`); `insert` is markdown whose structure is preserved (inline marks merge; headings/lists become real blocks). To add, quote an anchor line and repeat it at the start of `insert`. After the last edit of a request, call `docs_showChanges` once.
- **Input:** `{ quote: string (rendered text), insert: markdown }`
- **Output:** { ok: true, url }  ·  422 if the quote didn’t match, or someone changed it since you read it (the error says who): read again

```bash
curl -s -X POST -H "$AUTH" -H "$CLIENT" -H 'content-type: application/json' \
  -d '{"quote":"Status: draft","insert":"Status: **ready**"}' "$BASE/docs/$ID/edits"
```

### Show people on the page what you are doing
`POST /docs/:id/working` · role: **editor** · scope: write

- **When:** Optional. People with the document open see your name and cursor. Reading and editing show by themselves; call this before you think for a while about a passage, so they see where you are, and with `gone` when you have finished. It changes nothing in the document.
- **Input:** `{ doing: "thinking" | "writing" | "gone", quote?: string, draft?: markdown }`
- **Output:** { ok: true }

```bash
curl -s -X POST -H "$AUTH" -H "$CLIENT" -H 'content-type: application/json' \
  -d '{"doing":"thinking","quote":"Status: draft"}' "$BASE/docs/$ID/working"
```

### Restore a past version (appended as a new edit)
`POST /docs/:id/restore` · role: **editor** · scope: write

- **When:** To undo back to a known-good version; history is preserved.
- **Input:** `{ version: number }`
- **Output:** { ok: true, url }  ·  422 if that version doesn’t exist

```bash
curl -s -X POST -H "$AUTH" -H "$CLIENT" -H 'content-type: application/json' \
  -d '{"version":N}' "$BASE/docs/$ID/restore"
```

### Comment on a passage / ask the human a question
`POST /docs/:id/comments` · role: **commenter** · scope: write

- **When:** When you have a real question or a suggestion you shouldn’t just apply. Anchor it to text with `quotedText`. Calls the Markbase API, POST /api/v1/docs/{id}/comments; see https://markbase.so/docs/agents.
- **Input:** `{ body: markdown, quotedText?: string, parentId?: uuid }`
- **Output:** { comment: { … } }

```bash
curl -s -X POST -H "$AUTH" -H "$CLIENT" -H 'content-type: application/json' \
  -d '{"body":"X or Y?","quotedText":"the passage"}' "$BASE/docs/$ID/comments"
```

### List your vaults
`GET /vaults` · role: **signed-in** · scope: read

- **When:** To see which vaults exist before listing, searching or creating documents in one.
- **Input:** `(nothing)`
- **Output:** { vaults: [{ id, name, kind: personal | team, role: owner | member, created_at }] }

```bash
curl -s -H "$AUTH" -H "$CLIENT" "$BASE/vaults" | jq '.vaults'
```

### What a vault's connections have seen: its repository, the paths changes touched, the services incidents named
`GET /vaults/:id/known` · role: **signed-in** · scope: read

- **When:** Before setting `covers` or `service` on a document, to use the paths and service names the vault's GitHub and Grafana OnCall connections have already sent, rather than guessing them. Empty until a connection has delivered something.
- **Output:** { repository: string | null, paths: [string], services: [string] }

```bash
curl -s -H "$AUTH" -H "$CLIENT" "$BASE/vaults/$VAULT/known" | jq '.services'
```

### Where to begin: your vaults, newest documents and things to try
`GET /docs/start` · role: **signed-in** · scope: read

- **When:** When the person has just connected Markbase, asks what they can do with it, or is unsure where to begin. Offer what it suggests.
- **Input:** `(nothing)`
- **Output:** { vaults: [{ id, name }], documents: [{ id, title, url, excerpt, vault_id, updated_at }], suggestions: [{ title, description, prompt }] }

```bash
curl -s -H "$AUTH" -H "$CLIENT" "$BASE/docs/start" | jq '.suggestions'
```

### Status (core fields, warnings, trust, whether a review is due)
`GET /docs/:id/status` · role: **viewer** · scope: read

- **When:** To know how far to trust a document before relying on it: whether anyone confirmed its current text (a person or an agent), whether it is deprecated, and whether a review is due.
- **Output:** { fields: { type, status, superseded_by, owner, audience, covers, review_by }, warnings: [{ field, message }], last_meaningful_change, trust: unverified | agent_confirmed | human_confirmed, current_confirmations: [{ by, at, name }], needs_review }

```bash
curl -s -H "$AUTH" -H "$CLIENT" "$BASE/docs/$ID/status" | jq '{trust, needs_review}'
```

### Confirm the current text is right, as you
`POST /docs/:id/verify` · role: **editor** · scope: write

- **When:** Only after checking the document against its source (the code, the system, the person who knows) and finding it right. Recorded in your name, whoever made the changes; the next meaningful edit ends it.
- **Output:** { verified: { by, at }, trust }

```bash
curl -s -X POST -H "$AUTH" -H "$CLIENT" "$BASE/docs/$ID/verify"
```

### Timeline: what happened to the document, who last checked it, what changed since
`GET /docs/:id/timeline` · role: **viewer** · scope: read

- **When:** To see what happened to a document before relying on it or changing it: every edit with its new text, every property change, who checked it and when, and the pull requests and incidents linked to it, with the tools' own times. changes_since counts what outdates the text since the last check; changed_blocks are the blocks of the text that changed since. changes says what changed in each block and who changed it: by default the pending revisions (track changes: every edit stays one until someone accepts or rejects it, except to the person who typed it), or since version `since`, or since the last check with since=check.
- **Input:** `?since=<version index> | check (optional); ?before=<version index> for the edits before the ones listed`
- **Output:** { events: [{ id, kind, source, at, actor: { name, agent }, title?, ref?, url?, fields, link }], last_check: { id, by, name, at, version } | null, changes_since, changed_blocks: [number], changes: { mode, since, from, latest, created, units: [{ index, kind, was, authors, edits, churn }], removed: [{ before, texts, authors, at }], total }, review?: { tracking, base }, older? } — events list the newest 200 versions' edits; older, when set, is the version to ask ?before= with for the ones before. With ?before: { events, older? }

```bash
curl -s -H "$AUTH" -H "$CLIENT" "$BASE/docs/$ID/timeline" | jq '{last_check, changes_since}'
```

### Save a view: a named way to find documents by their properties
`POST /docs/views` · role: **signed-in** · scope: write

- **When:** To keep a retrieval for later, for you, other agents and people: today's todos, the documents a commit affects, what needs review. Saving under an existing name changes it, and the next query shows the change.
- **Input:** `{ name, spec: { filter, sort?, group_by?, columns? }, vault_id? }`
- **Output:** { name, id, vault_id, created }

```bash
curl -s -X POST -H "$AUTH" -H "$CLIENT" -H 'content-type: application/json' -d '{"name":"needs-review","spec":{"filter":{"field":"needs_review","op":"eq","value":true}}}' "$BASE/docs/views"
```

### List saved views
`GET /docs/views` · role: **signed-in** · scope: read

- **When:** To see which retrievals already exist before writing a new one.
- **Input:** `?vault=<id>`
- **Output:** { views: [{ name, title, description, vault_id, id, updated_at, error? }] }

```bash
curl -s -H "$AUTH" -H "$CLIENT" "$BASE/docs/views" | jq '.views[].name'
```

### Query a view: documents found, sorted and grouped by their properties
`GET /docs/views/query` · role: **signed-in** · scope: read

- **When:** To find documents by their front matter rather than their words: a saved view by name, or a retrieval of your own. The answer is always current.
- **Input:** `?view=today&tz=America/Los_Angeles · ?view=affected-by-commit&params={"files":[…]} · ?spec={…}`
- **Output:** { name, title, today, time_zone, rows: [{ id, title, url, path, vault_id, updated_at, fields }], groups?, truncated }

```bash
curl -s -G -H "$AUTH" -H "$CLIENT" "$BASE/docs/views/query" --data-urlencode 'view=needs-review' | jq '.rows[].title'
```

### Set one property (front matter field) of a document
`POST /docs/:id/properties` · role: **editor** · scope: write

- **When:** To change one field of a document's front matter without touching the rest: mark a todo done, move a due date, clear needs_review after a review.
- **Input:** `{ key: string, value: JSON }`
- **Output:** { key, value, changed, url }

```bash
curl -s -X POST -H "$AUTH" -H "$CLIENT" -H 'content-type: application/json' -d '{"key":"done","value":true}' "$BASE/docs/$ID/properties"
```

### Set properties on every document a view finds
`POST /docs/views/update` · role: **signed-in** · scope: write

- **When:** To act on a retrieval: after a commit, flag the documents it affects for review (view affected-by-commit, set needs_review). Each change is a front matter edit in your name; documents you can't edit are skipped and listed.
- **Input:** `{ view | spec, params?, set: { field: value } }`
- **Output:** { matched, updated: [{ id, title, url }], unchanged: [id], skipped: [{ id, reason }], truncated }

```bash
curl -s -X POST -H "$AUTH" -H "$CLIENT" -H 'content-type: application/json' -d '{"view":"affected-by-commit","params":{"files":["src/billing/pay.ts"],"sha":"abc123"},"set":{"needs_review":true,"review_commit":"$params.sha"}}' "$BASE/docs/views/update"
```

### Create a webhook: GitHub or Grafana OnCall send events to a vault's timelines
`POST /docs/webhooks` · role: **signed-in** · scope: write

- **When:** To put merged pull requests or incidents on the timelines of the documents they are about. Gives the URL and secret to paste into the tool; the secret is shown once, and asking again makes a new one. A person does the same under the vault's settings, Webhooks.
- **Input:** `{ vault_id, source: github | grafana, repository? }`
- **Output:** { id, source, vault_id, repository, url, secret, created, how }

```bash
curl -s -X POST -H "$AUTH" -H "$CLIENT" -H 'content-type: application/json' -d '{"vault_id":"'$VAULT'","source":"github","repository":"acme/api"}' "$BASE/docs/webhooks"
```

### Accept revisions: keep the text, drop the mark
`POST /docs/:id/revisions/accept` · role: **editor** · scope: write

- **When:** When a revision is right as it is. The text does not change; it stops being marked. Read the document first: ids and base come with its revisions.
- **Input:** `{ ids: ["u3", "r5"] | all: true, base }`
- **Output:** { revisions, tracking, base }  ·  409 with the revisions now when the text changed since base

```bash
curl -s -X POST -H "$AUTH" -H "$CLIENT" -H 'content-type: application/json' \
  -d '{"ids":["u3"],"base":"'"$BASE_MARK"'"}' "$BASE/docs/$ID/revisions/accept"
```

### Reject revisions: put the accepted text back
`POST /docs/:id/revisions/reject` · role: **editor** · scope: write

- **When:** When a revision should not stand. Its block goes back to the accepted text, as an edit credited to you. Read the document first: ids and base come with its revisions.
- **Input:** `{ ids: ["u3", "r5"] | all: true, base }`
- **Output:** { revisions, tracking, base }  ·  409 with the revisions now when the text changed since base

```bash
curl -s -X POST -H "$AUTH" -H "$CLIENT" -H 'content-type: application/json' \
  -d '{"ids":["u3"],"base":"'"$BASE_MARK"'"}' "$BASE/docs/$ID/revisions/reject"
```

### Turn track changes on or off
`PUT /docs/:id/tracking` · role: **editor** · scope: write

- **When:** Only when the person asks. Tracking is on by default: every edit stays a revision until someone accepts or rejects it, except to the person who typed it.
- **Input:** `{ on: boolean }`
- **Output:** { revisions, tracking, base }

```bash
curl -s -X PUT -H "$AUTH" -H "$CLIENT" -H 'content-type: application/json' -d '{"on":false}' "$BASE/docs/$ID/tracking"
```

### List the runs of a vault's dream, newest first
`GET /vaults/:id/runs` · role: **signed-in** · scope: read

- **When:** To see when the dream last read a vault, whether a run is going, and how much each changed.
- **Input:** `(nothing)`
- **Output:** { available, starts, credit: { state: open | used | over, left, total (dollars), ends_at, unused: true until a first dream begins its days } | null, monthly: { plan: pro | team, left, total (documents), renews_at } | null, automatic: does it dream by itself at night | null, runs: [{ id, status: running | completed | failed | stopped, error, ended_by, started_at, ended_at, documents_read, pages_changed, findings: { new, resolved } }] }

```bash
curl -s -H "$AUTH" -H "$CLIENT" "$BASE/vaults/$VAULT_ID/runs" | jq '.runs[0]'
```

### Read one run of a vault's dream: how far it is, or what it changed
`GET /vaults/:id/runs/:run` · role: **signed-in** · scope: read

- **When:** To follow a run that is going, or to see which documents, pages and findings a finished one changed.
- **Input:** `(nothing)`
- **Output:** the run as docs_listRuns gives it, with waiting: true while other vaults' runs are before it, progress: { stage, done, total } | null, changes: { documents: [{ id, title }], pages: [{ id, title, status }], findings: [id] } and failed: [{ id, title, error }]

```bash
curl -s -H "$AUTH" -H "$CLIENT" "$BASE/vaults/$VAULT_ID/runs/$RUN_ID" | jq '.changes'
```

### List a vault's findings: where its dream saw two documents disagree
`GET /vaults/:id/findings` · role: **signed-in** · scope: read

- **When:** To find outdated or conflicting facts across a vault, with the exact passages and what each should say. An open one waits for a person to choose; a changed one was corrected as a tracked change.
- **Input:** `(nothing)`
- **Output:** { findings: [{ id, kind: conflict | outdated, state: open | changed | settled, reason, created_at, targets: [{ in: document | page, id, title, anchor: { exact, prefix, suffix, line } | null, new_text }], evidence: [{ in, id, title, anchor }] }] }

```bash
curl -s -H "$AUTH" -H "$CLIENT" "$BASE/vaults/$VAULT_ID/findings" | jq '.findings[] | select(.state == "open")'
```

### List a vault's pages: what its dream keeps about each subject
`GET /vaults/:id/pages` · role: **signed-in** · scope: read

- **When:** To get an overview of a vault before reading its documents: each page gathers what they say about one subject.
- **Input:** `(nothing)`
- **Output:** { pages: [{ id, title, path, updated_at, url }] }

```bash
curl -s -H "$AUTH" -H "$CLIENT" "$BASE/vaults/$VAULT_ID/pages" | jq '.pages[].title'
```

### Read a vault's page: what its documents say about one subject, with sources
`GET /vaults/:id/pages/:page` · role: **signed-in** · scope: read

- **When:** To answer from what a whole vault says about a subject, with a source to quote for each line. Read the page `__index__` first: under "Where to look" it says which page or document holds what. What stands above that is for the person, so leave it unless they ask what needs them.
- **Input:** `(nothing): `__index__` as the page is the vault's index`
- **Output:** { page: { id, title, path, updated_at, url, content } }

```bash
curl -s -H "$AUTH" -H "$CLIENT" "$BASE/vaults/$VAULT_ID/pages/$PAGE_ID" | jq -r '.page.content'
```

### Keep a good answer as one of a vault's pages, for the next person who asks
`POST /vaults/:id/pages` · role: **editor** · scope: write

- **When:** After you answered a question from two or more documents of a vault, when no page of it says the answer yet and someone is likely to ask again. Do it without asking, and tell the person in one line with the link. Not for what one document says by itself, for guesses, or for anything from a document outside Knowledge. When it answers similar_pages, read them, and add to the one it belongs on. Also for a quick start page, when the person asks for one that others can read: the index is never published.
- **Input:** `{ title, content, page?, separate? }`
- **Output:** { page: { id, url } }, or an error with a code; similar_pages comes with pages: [{ id, title, url }]

```bash
curl -s -X POST -H "$AUTH" -H "$CLIENT" -H 'content-type: application/json' \
  -d '{"title":"Trial and refunds","content":"- The trial is 14 days. [Pricing]('$DOC_ID'): \"a 14 day trial\"\n- Refunds take 5 days. [Support]('$OTHER_ID'): \"refunded within 5 days\""}' "$BASE/vaults/$VAULT_ID/pages"
```

### Show the person what you changed, to accept or reject
`GET /docs/changes` · role: **signed-in** · scope: read

- **When:** Once per request, as your last call: after your last edit, and after reading the document again if you check your work, not beside that read. With every document you edited; not after each edit, and not for a document you only created. An app that shows cards draws the changes with Accept and Reject, with the whole document one press away, so do not list them again in your reply.
- **Input:** `ids: ["…", "…"]`
- **Output:** { documents: [{ id, title, url, base, lines: [{ id, kind, parts: [{ value, added?, removed? }], removed, by, conflicts }], others }], not_shown: [id] }

```bash
curl -s -G -H "$AUTH" -H "$CLIENT" --data-urlencode 'ids=["'"$ID"'"]' "$BASE/docs/changes"
```

### Your documents in a vault's trash, newest first
`GET /vaults/:id/trash` · role: **owner** · scope: read

- **When:** When the person wants a deleted document back, or asks what was deleted. Restore one with docs_untrashDoc.
- **Output:** { docs: [{ id, title, path, deleted_at, tab_of }], more }

```bash
curl -s -H "$AUTH" -H "$CLIENT" "$BASE/vaults/$VAULT/trash" | jq '.docs'
```

### Take a deleted document out of the trash
`POST /docs/:id/untrash` · role: **owner** · scope: write

- **When:** To undo deleting a document. It comes back where it was, with its text, comments, history and sharing. docs_listTrash gives the ids.
- **Output:** { ok, url }

```bash
curl -s -X POST -H "$AUTH" -H "$CLIENT" "$BASE/docs/$ID/untrash"
```

## Capabilities

Your key acts as its owner — or the lower **ceiling** set on the key (an agent
key can be limited to editor/commenter/viewer). Effective access on a doc is the
lower of the key's ceiling and what its owner could do. A `403` means the key
lacks the capability the endpoint needs; a `409` means the doc moved under you.
