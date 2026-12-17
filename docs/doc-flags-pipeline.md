# Doc flags pipeline: hourly scans, two milestones, any number of sources

Status: draft · 2026-12-07 · not started

How Markbase decides that a document conflicts with another, is outdated, or
is unchecked. It refines the storage sketch in the "Document labels" section
of [`cards-lenses-duties.md`](./cards-lenses-duties.md), which stays the
reference for what the labels mean and where the UI shows them.

Two milestones, one pipeline:

- **Milestone 1.** Every hour, scan each vault for new and changed documents.
  Each one is checked against the rest of the vault for conflicts, and for
  older documents it makes outdated. Until a person confirms it, a new
  document sits under Unchecked.
- **Milestone 2.** Every hour, also take in commits. Documents a commit makes
  wrong are labelled outdated, with the commit as evidence.

Slack, mail and other connectors come later. The design goal is that adding
one is a new adapter file and nothing else.

Assumption to confirm: in Milestone 1 there are no commits, so "outdated"
means *outdated by a newer document*.

---

## The idea: everything is a signal, every check compares statements

A new document, a commit and a Slack thread are the same thing to the
pipeline: a **signal**, a dated piece of text from a source, with references
to what it is about. The pipeline has four stages and only the first knows
which source a signal came from.

```
 sources            1 intake         2 statements        3 compare          4 flags
 vault docs  ─┐
 GitHub      ─┼─▶  docs.signals ─▶  docs.statements ─▶  candidates, then  ─▶ docs.doc_flags
 Slack, ...  ─┘    (one shape)      (fact, value)       a judge               + evidence
```

1. **Intake.** A source adapter turns its raw material into signals. Pull
   sources are read from a cursor; push sources (webhooks) insert as they
   arrive. Both land in one table and wait for the scan.
2. **Statements.** A model extracts the checkable statements from the signal:
   "Pro costs $29", "invites expire after 7 days", "`doc-app.ts` moved to
   `packages/shared`". Documents get statements too, from their changed blocks.
3. **Compare.** For each new statement, find existing statements about the same fact
   (cheap retrieval), then a judge says how they relate: agrees, conflicts,
   supersedes, unrelated.
4. **Flags.** Conflicts and supersessions become flags with evidence on
   every side. Unchecked needs no model and is computed from history.

Because stage 3 compares statements and not sources, a Slack message that
contradicts a document, and a commit that contradicts a document, go through
the same code as two documents that contradict each other.

---

## Data model

Five tables in the `docs` schema. All are server-only (RLS on, no grants), and
all are derived: they can be rebuilt from the vault and the sources.

```sql
-- One row per thing that arrived. Idempotent on the source's own id.
create table docs.signals (
  id           uuid primary key default gen_random_uuid(),
  vault_id     uuid not null references docs.vaults (id) on delete cascade,
  source       text not null,            -- 'vault' | 'github' | 'slack' | ...  (checked in code, see below)
  kind         text not null,            -- 'doc.changed' | 'commit.pushed' | 'pr.merged' | 'message.posted'
  external_id  text not null,            -- doc id + version, commit sha, Slack ts
  at           timestamptz not null,     -- the source's time, never arrival time
  actor        text not null,            -- ActorRef: human:<id>, agent:<name>, or a display name
  title        text,
  url          text,
  doc_id       uuid references docs.documents (id) on delete cascade,  -- set when the signal IS a document
  refs         jsonb not null default '{}',   -- { paths:[], prs:[], shas:[], doc_ids:[], urls:[] }
  body_ref     text,                     -- where the text is: null for a document (read it live), else a stored excerpt key
  state        text not null default 'pending',  -- pending | processed | skipped | failed
  attempts     int  not null default 0,
  processed_at timestamptz,
  created_at   timestamptz not null default now(),
  unique (vault_id, source, external_id)
);
create index on docs.signals (vault_id, state, at);

-- Where each pull source got to, per vault.
create table docs.scan_cursors (
  vault_id   uuid not null references docs.vaults (id) on delete cascade,
  source     text not null,
  cursor     text,                       -- opaque to the pipeline: a timestamp, a sha, a Slack ts
  last_run_at timestamptz,
  last_error text,
  primary key (vault_id, source)
);

-- Checkable statements, from documents and from signals alike. Until the
-- release after 20261214100000_doc_flags_statements.sql, a view named
-- docs.claims (its name before) stands in for builds that still say claims.
create table docs.statements (
  id          uuid primary key default gen_random_uuid(),
  vault_id    uuid not null references docs.vaults (id) on delete cascade,
  doc_id      uuid references docs.documents (id) on delete cascade,   -- a document's statement
  signal_id   uuid references docs.signals (id) on delete cascade,     -- or a signal's (commit, chat)
  fact_key    text not null,             -- normalized subject: 'pricing.pro.monthly'
  subject     text not null,             -- as written: 'Pro monthly price'; searched
  value       text not null,             -- '$29'
  quote       text not null,             -- the sentence, for evidence
  anchor      jsonb,                     -- CRDT anchor in the document; null for signals
  as_of       timestamptz not null,      -- when it was stated
  doc_version int,
  retired_at  timestamptz,               -- the passage changed or went away
  check (doc_id is not null or signal_id is not null)
);
create index on docs.statements (vault_id, fact_key) where retired_at is null;
create index on docs.statements using gin (to_tsvector('simple', subject)) where retired_at is null;

-- One row per problem. A conflict is one flag however many documents hold a side.
create table docs.doc_flags (
  id          uuid primary key default gen_random_uuid(),
  vault_id    uuid not null references docs.vaults (id) on delete cascade,
  kind        text not null,             -- 'conflict' | 'outdated' | 'unchecked'
  fact_key    text,                      -- conflict, outdated; null for unchecked
  how         text not null,             -- the "How Markbase found this" line
  status      text not null default 'open',   -- open | resolved | dismissed
  resolution  jsonb,                     -- which side was kept, or 'still true at <sha>'
  resolved_by text,
  resolved_at timestamptz,
  found_at    timestamptz not null default now(),
  unique (vault_id, kind, fact_key)      -- with a partial unique index for unchecked on the doc
);

-- What the flag stands on: each side, each commit, each message.
create table docs.doc_flag_evidence (
  flag_id uuid not null references docs.doc_flags (id) on delete cascade,
  doc_id     uuid references docs.documents (id) on delete cascade,   -- the document this row labels
  statement_id uuid references docs.statements (id) on delete set null,  -- claim_id, its twin, goes in release B
  signal_id  uuid references docs.signals (id) on delete set null,    -- the commit or message behind it
  role       text not null,              -- 'side' | 'outdated' | 'cause' | 'subject'
  quote      text,
  anchor     jsonb
);
create index on docs.doc_flag_evidence (doc_id);
```

Notes on the choices:

- **`source` and `kind` are text checked in code, not a SQL `check`.** The
  existing `docs.doc_events` and `docs.webhooks` carry
  `check (source in ('github','grafana'))`, so every new connector is a
  migration. Here the list lives in `@markbase/shared/docs` (one definition,
  next to `WEBHOOK_SOURCES`) and the adapter registry refuses unknown values.
- **A document's labels are a query:** open flags joined through
  `doc_flag_evidence.doc_id`. The sidebar's "Needs a look" section, the tab dot
  and the panel count all read that one query, exposed through `useDocAnswer`.
- **`doc_events` stays** as the timeline's table. It only holds events
  already linked to a document, so it cannot be the intake table; the scan
  writes to it from signals when a link is found.
- **Nothing is dropped or retyped.** All five tables are new, so the
  expand-and-contract rule is not in play.

---

### Renaming claims to statements

The table was `docs.claims` and the evidence column `claim_id` until
statements got their name. The rename takes two releases (AGENTS.md, expand
and contract):

- **Release A**, `20261214100000_doc_flags_statements.sql`: renames the table
  to `docs.statements` and leaves a view `docs.claims` over it; adds
  `doc_flag_evidence.statement_id` beside `claim_id`, filled from it, with a
  trigger that keeps the two equal whichever one a build writes. The code
  reads and writes only `docs.statements` and `statement_id`.
- **Release B**, once release A's code serves production: a migration that
  drops the view `docs.claims`, the trigger
  `doc_flag_evidence_statement_twin` and its function, and the column
  `claim_id`. It drops a column, so migrate.yml dumps `doc_flag_evidence`
  and waits for approval; its PR names release A as the one that removed the
  last reader.

## Source adapters

One interface, in `packages/features/flags/src/server/sources/`. An adapter
knows its tool; it never touches statements or flags.

```ts
export interface SignalSource {
  id: SourceId;                                   // 'vault' | 'github' | 'slack'
  /** How much a statement from here outweighs a document. See "Authority". */
  authority: "code" | "document" | "conversation";
  /** Pull sources: everything since the cursor, and the new cursor. */
  pull?(vault: VaultRef, cursor: string | null, budget: Budget): Promise<{ signals: NewSignal[]; cursor: string | null }>;
  /** Push sources: what a verified webhook delivery holds. */
  parse?(delivery: Delivery): NewSignal[];
  /** The text to extract statements from: a document's changed blocks, a diff, a thread. */
  text(signal: StoredSignal): Promise<SignalText | null>;
  /** Which existing documents this signal can be about, without a model. */
  candidates(signal: StoredSignal): Promise<DocCandidate[]>;
}
```

| Source | Milestone | Intake | A signal is | `text()` | `candidates()` |
|---|---|---|---|---|---|
| `vault` | 1 | pull: documents whose version moved since the cursor | one document at one version | the blocks changed since the last scanned version | documents sharing a `fact_key`, a wikilink or a `covers` path |
| `github` | 2 | push: the existing webhook | one merged PR or pushed commit | the diff, limited to hunks near matched paths | `linkEvent()`: `covers` globs and mentions, which exists |
| `slack` | later | push (Events API) or pull (channel history from a cursor) | one thread | the thread, after a "is this a decision or a fact" filter | documents sharing a `fact_key` or linked in the thread |
| mail, Linear, ... | later | either | one thread or issue | its text | same |

Adding a connector is: one adapter file and one entry in the source list. No
migration, no change to stages 2 to 4.

### The Connections tab is the intake's front door

Intake is not a new surface. The vault's Connections tab
(`connections-tab.tsx`, `vault-connections.tsx`, opened as the special tab
`connections`) already lists what feeds a vault: agents for the account, and
per vault the GitHub and Grafana OnCall webhooks stored in `docs.webhooks`
(behind the `runbooks` flag). Every source in this pipeline is a row there.

- **One registry, two readers.** The source list (`WEBHOOK_SOURCES` today)
  becomes the list of signal sources. The tab renders a card per entry from
  the adapter's own description (`WEBHOOK_TOOLS` today: name, icon, what it
  does, how to set it up); the scan reads the same entry to know whether to
  pull or wait for a push.
- **Connecting is what starts intake.** A connected webhook row means pushes
  land in `docs.signals`. A pull source stores its credential on the
  connection and gets a `scan_cursors` row. Disconnecting stops both; signals
  already taken in stay.
- **The vault itself is always connected.** It shows as the first row,
  "This vault's documents", so Milestone 1 needs no setup.
- **Each row reports its intake:** last received (the existing
  `last_received_at`), signals in the last day, how many became flags, and
  the last error from `scan_cursors`. That is where a person sees that Slack
  stopped delivering.
- **`docs.webhooks` generalizes to connections.** Its
  `check (source in ('github','grafana'))` is dropped in favour of the code
  registry, and it gains a nullable `config jsonb` (repository, channels, an
  installation id) for sources that pull. Additive first; the check is dropped
  one release later, per expand-and-contract.
- **The flag.** Webhooks sit behind `runbooks` today. Flags needs the
  GitHub row from Milestone 2, so that row moves behind the flags feature
  instead.

### Authority

Who wins when a signal and a document disagree depends on the source, and
this is the one rule a new connector must declare:

- **code**: what the code does is true. A commit that contradicts a document
  makes the document **outdated**.
- **document**: two documents are peers. A disagreement is a **conflict**,
  unless one supersedes the other (below).
- **conversation**: a chat message is a lead, never a ruling. A Slack thread
  that contradicts a document raises an **outdated** flag worded as a
  question ("A thread on Dec 4 says $39. This says $29."), and it never
  rewrites or outranks a document a person has confirmed.

---

## The hourly scan

One cron, one route, bounded work per run.

> **Paused on 2026-12-17.** The hosted app no longer schedules this scan:
> its cron is gone from `apps/web/vercel.json`. In a week it processed 3
> signals, all "unchecked" flags, because OpenRouter refused its key, and
> the experiment in Zeroth found that checking whole documents against each
> other finds what the statements path misses (6 of 6 planted
> contradictions, against 3 of 6). The scan comes back as the
> whole-document check, on the same route. The code below stays until then.

- **Schedule.** `0 * * * *` in `apps/web/vercel.json`, calling
  `GET /api/cron/scan-vaults` with the `CRON_SECRET` bearer check, as
  `classify-unread` does. The manifest cannot declare a cron, so the
  schedule is written by hand until the manifest gains `duties` (see the
  cards design).
- **Which vaults.** Those with a pending signal or a pull source whose
  `last_run_at` is over an hour old, oldest first. A vault with nothing new
  costs one indexed query.
- **Per vault, in order:**
  1. Take a lock (`pg_try_advisory_xact_lock` on the vault id) so two runs
     never scan one vault at once.
  2. For each pull source: `pull(cursor)`, insert signals
     (`on conflict do nothing`), save the new cursor in the same transaction.
  3. Process pending signals oldest first, each in its own transaction:
     statements, compare, flags, then `state = processed`.
  4. Recompute Unchecked for documents the run touched.
- **Bounds.** A run stops at a token budget and at 240 seconds
  (`maxDuration: 300`). Whatever is left stays `pending` for the next hour.
  A signal that fails three times is `failed` and reported through
  `logFailure`; it never blocks the queue.
- **First scan of a vault** is the same code with a null cursor: every
  document is a signal. It is processed newest first under the same budget,
  so a large vault fills in over several hours and the most recent work is
  labelled first.

Hourly polling is the floor, not the design. Push sources already insert the
moment a webhook arrives; when the server runner exists the same per-vault
function runs on arrival and the cron becomes the safety net.

---

## Milestone 1: new documents

### Intake

The `vault` adapter lists documents whose `version` is greater than the one
recorded in the cursor (the cursor is the greatest `updated_at` seen; the
signal's `external_id` is `<doc_id>@<version>`, so re-scans are no-ops).
Formatting-only edits are skipped using the existing
`last_meaningful_change`.

### Statements

For each document signal, a model reads the blocks changed since the last
scanned version and returns statements as JSON (`chatJson`, a small model):

```json
[{ "subject": "Pro monthly price", "value": "$29", "quote": "Pro is $29 a month, billed yearly.", "block": 14 }]
```

- Only statements another document could contradict: prices, dates, owners,
  decisions, names of things, whether something exists or is supported.
  Opinions, plans without a decision, and narrative are left out.
- The statements of changed blocks replace that block's earlier statements
  (`retired_at`), so a document that fixed itself stops conflicting.
- A cap per document (30) keeps a long reference page from flooding the table.

### Compare

1. **Retrieve.** For each new statement, existing live statements in the vault with
   the same `fact_key`, or whose `subject` matches by full-text search, or
   that sit in a document the new one links to. No embeddings exist in the
   repo, so Milestone 1 uses Postgres full-text search behind one function,
   `relatedStatements(statement)`. When recall is the problem, that function gains
   pgvector without touching its callers.
2. **Judge.** One model call per pair or small batch, with both quotes, their
   dates, authors, and each document's `status` and `superseded_by`:

   | Verdict | When | Result |
   |---|---|---|
   | `agrees` | same value | merge `fact_key`s; nothing shown |
   | `unrelated` | different fact, scope, time or environment | nothing |
   | `supersedes` | the newer statement replaces the older: the older doc is `deprecated`, or names the newer in `superseded_by`, or the newer is a recorded decision by the older's owner | **Outdated** on the older document, evidence: the newer statement |
   | `conflicts` | everything else where values differ | **Conflict**, one flag for the `fact_key`, evidence: every side |

   When the judge is unsure between the last two, it is a conflict: a person
   picks, and the pick is stored on the `fact_key`.
3. **Dedupe.** `unique (vault_id, kind, fact_key)`: a third document joining an
   existing conflict adds an evidence row, not a second flag.

### Unchecked

No model. A document is unchecked when most of its current text is
agent-written (version history) or it has never been confirmed, and no person
has confirmed it since its last meaningful change. `docStatus` already
computes this as `trust: unverified`; the scan mirrors it into a flag so
the three labels share one query. So every new document starts under
Unchecked and leaves it when a person confirms it (`docs_verifyDoc`), whether
or not it also has a conflict.

### Done when

Against a real Supabase, in the style of `doc-types.live.test.ts`:

1. A new document appears under Unchecked within one scan.
2. Two documents stating different prices produce one conflict flag with
   both quotes; a third document restating one side joins it.
3. A newer decision document makes the older one outdated, not conflicted.
4. Editing the losing passage clears the flag on the next scan.
5. A second scan with nothing changed makes no model call.
6. Confirming a document removes it from Unchecked; a later agent edit puts
   it back.

---

## Milestone 2: commits

### Intake

The GitHub webhook exists (`handlers/webhooks.ts`, `webhook-sources.ts`), but
today an event is stored only if `linkEvent` finds a document for it, and is
otherwise dropped. Change: the handler writes every verified `pr.merged` and
`commit.pushed` to `docs.signals` first (`refs.paths` from the payload's file
list), and returns. Linking moves into the scan.

"Scan every hour and check commits" is therefore: the webhook delivers
commits as they happen; the hourly scan processes the ones that arrived.

### Candidates (no model)

For each commit signal, the documents it can be about:

- `linkEvent()` as it is: `covers` globs matching a changed path, and
  documents whose text names a changed path.
- New: documents with a live statement whose `quote` names the PR number, the sha
  or a changed path.

A commit with no candidates is `skipped` at zero cost. The pair
(signal, document) is recorded so the same commit is never checked against
the same document twice.

### Confirm

An agent reads the diff against only the candidate's matching passages and
answers, per passage: still true, now false, or cannot tell.

- **Now false**: an Outdated flag on the document, evidence = the commit
  signal plus the passage's anchor. N commits against one document collapse
  into one flag with N evidence rows ("Outdated by 4 commits").
- **Cannot tell** is stored and not shown.

**The diff is the gap.** The webhook payload lists changed files, not their
contents, and the repo has no GitHub API credential. Options:

1. A GitHub App installed on the repository, giving a read-only installation
   token per vault connection. Recommended: it is also what Slack-style
   "pull" needs elsewhere, and it lets a first scan read recent history.
2. For vaults mounted inside the repository, the local sync daemon reads the
   diff from the working copy. No new credential, but only works while a
   machine is on.
3. Without either: judge from the commit message and file list alone. Usable
   for renames and deletions, weak for behaviour changes. Flags from this
   path are stored as low confidence and not shown.

### Conflicts in Milestone 2

A commit never conflicts with a document; code has authority, so the document
is outdated. Document-to-document conflicts keep coming from Milestone 1's
path, and they also re-run when a commit-driven update rewrites a document.

### Resolve

- **Update from these commits**: an agent edit citing each sha. The edit is a
  new document signal, so the next scan re-extracts its statements and clears the
  flag by itself.
- **Still true**: a confirmation recorded at the latest sha
  (`resolution: { confirmed_at_sha }`). Only a later commit that is a
  candidate again reopens it.

### Done when

1. A merged PR that renames a path a document names produces an Outdated
   flag citing the sha, anchored to the passage.
2. A commit touching nothing any document covers or mentions makes no model
   call.
3. Four commits against one document show as one flag with four pieces of
   evidence.
4. "Still true" holds until the next touching commit, then the label returns.
5. Updating the document from the commits clears the flag on the next scan.

---

## What Slack and other connectors change

Nothing in stages 2 to 4. What each needs of its own:

- **A filter before statements.** Most chat is not a statement of fact. The Slack
  adapter's `text()` returns a thread only if a cheap classifier says it holds
  a decision, a date, a number or an owner. Everything else is `skipped`.
- **Scope.** Only channels a person connected to the vault. The signal stores
  a short excerpt and the permalink, not the history.
- **Evidence without a document.** `doc_flag_evidence.signal_id` with a null
  `doc_id` is a side that lives outside the vault; the panel shows it as a
  quoted message with a link.
- **Authority `conversation`**, so it raises questions and never overrules a
  confirmed document.
- **Identity.** The adapter maps the tool's user to an `ActorRef` where it
  can, so "Priya said" and "Priya wrote" are the same person.

Likely next sources, each one adapter: mail (the email feature already syncs
it), Linear or GitHub issues, Grafana incidents (already a webhook source),
meeting notes.

---

## Where the code goes

Inside the documents feature, not a package of its own. Flags are shown in
the documents UI (the tree, the tab strip, the panel) and `docs_readDoc` has to
return them, so a separate feature would need the documents feature to import
it back. Only `docs` is in the released build, too.

```
packages/shared/src/docs/doc-flags.ts        vocabulary, prompts, parsers, what a verdict becomes (pure)
packages/features/docs/src/server/
  doc-flags-store.ts                         every read and write, behind `DocFlagsStore`
  doc-flags-scan.ts                          the rules: intake, statements, judge, flags, unchecked
  flags.ts                               the scan with real parts; list, confirm, dismiss
packages/features/docs/src/handlers/doc-flags.ts   docs_docFlags, docs_listFlags, docs_dismissFlag
apps/web/src/app/api/cron/scan-vaults/route.ts    the hourly run, behind CRON_SECRET
supabase/migrations/20261207100000_flags.sql   the five tables
```

A second source (GitHub in milestone 2) adds its adapter beside the vault's
intake in `doc-flags-scan.ts`, behind the `SignalSource` name it adds to
`@markbase/shared/docs`.

**As built in milestone 1, and where it is simpler than the text above:**

- Statements are read from the whole document whenever its meaning changes, not
  from its changed blocks only. Formatting-only edits are skipped by comparing
  a hash of `meaningOf`. Per-block extraction is the next cost saving.
- The vault lock is a `locked_until` time on `scan_cursors`, not an advisory
  lock: the server talks to Postgres through PostgREST.
- `statements.anchor` and `doc_flag_evidence.anchor` are not stored yet. Evidence
  carries the quote, which is what the panel highlights by.
- The hourly schedule is in `apps/web/vercel.json` (`0 * * * *`); the hosted
  app is on a plan that allows it.
- A model that cannot be asked (its key refused, or unreachable after
  retries) stops the run and leaves every signal with its tries: `ModelDown`
  in `doc-flags-scan.ts`. The route reports it through `logFailure`. A
  question that gets no usable answer still counts against its signal.
- Resolving by editing (an agent rewriting the losing side) is not built.
  A flag closes when the scan sees the disagreement gone, when a person
  confirms the document (unchecked), or when it is dismissed.

- Model calls go through `chatJson` (`@markbase/server/llm`). Extraction and
  the Slack filter use the small default model; the judge and the diff check
  use a stronger one, set by env like `OPENROUTER_MODEL`.
- `docs_readDoc` and `docs_docStatus` include a document's open flags, so
  an agent is told a runbook is outdated before it follows it.
- Failures use `answerFailure` and `logFailure`; a schema that is behind the
  build is reported by `schemaGap`, not guessed.

---

## Cost and safety

- **Nothing changes, nothing is spent.** Cursors and `unique` keys make every
  stage idempotent; an idle vault costs one query an hour.
- **Budgets.** Per vault per day: tokens and model calls, stored on the scan
  run. Over budget, signals wait.
- **Rough size.** A person adds 2 to 3 documents a day; a team of 20 about
  50. At 50 documents and 50 commits a day, with a handful of candidate pairs
  each, a vault is in the low hundreds of small model calls a day.
- **A flag must have evidence.** A flag with no `doc_flag_evidence` row
  is never written.
- **The pipeline never edits a document.** It only labels. Edits happen when a
  person picks an action, as an attributed agent edit.
- **Private vaults stay private.** Statements and flags carry `vault_id` and
  are read through the same permission check as the document; a conflict
  never quotes a document the viewer cannot open.

---

## Open questions

- Milestone 1's "outdated": confirm it means outdated by a newer document.
- GitHub App (option 1) or mounted-repo diffs (option 2) for Milestone 2?
- Should a conflict between a confirmed document and an unconfirmed one
  default to the confirmed side, or always ask?
- Personal and work documents share vaults today. Does the scan need an
  opt-out folder or property (`flags: off`)?
