# Findings pipeline: hourly scans, two milestones, any number of sources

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

## The idea: everything is a signal, every check compares claims

A new document, a commit and a Slack thread are the same thing to the
pipeline: a **signal**, a dated piece of text from a source, with references
to what it is about. The pipeline has four stages and only the first knows
which source a signal came from.

```
 sources            1 intake         2 claims           3 compare          4 findings
 vault docs  ─┐
 GitHub      ─┼─▶  docs.signals ─▶  docs.claims  ─▶  candidates, then  ─▶ docs.findings
 Slack, ...  ─┘    (one shape)      (fact, value)    a judge               + evidence
```

1. **Intake.** A source adapter turns its raw material into signals. Pull
   sources are read from a cursor; push sources (webhooks) insert as they
   arrive. Both land in one table and wait for the scan.
2. **Claims.** A model extracts the checkable statements from the signal:
   "Pro costs $29", "invites expire after 7 days", "`doc-app.ts` moved to
   `packages/shared`". Documents get claims too, from their changed blocks.
3. **Compare.** For each new claim, find existing claims about the same fact
   (cheap retrieval), then a judge says how they relate: agrees, conflicts,
   supersedes, unrelated.
4. **Findings.** Conflicts and supersessions become findings with evidence on
   every side. Unchecked needs no model and is computed from history.

Because stage 3 compares claims and not sources, a Slack message that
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

-- Checkable statements, from documents and from signals alike.
create table docs.claims (
  id          uuid primary key default gen_random_uuid(),
  vault_id    uuid not null references docs.vaults (id) on delete cascade,
  doc_id      uuid references docs.documents (id) on delete cascade,   -- a document's claim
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
create index on docs.claims (vault_id, fact_key) where retired_at is null;
create index on docs.claims using gin (to_tsvector('simple', subject)) where retired_at is null;

-- One row per problem. A conflict is one finding however many documents hold a side.
create table docs.findings (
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

-- What the finding stands on: each side, each commit, each message.
create table docs.finding_evidence (
  finding_id uuid not null references docs.findings (id) on delete cascade,
  doc_id     uuid references docs.documents (id) on delete cascade,   -- the document this row labels
  claim_id   uuid references docs.claims (id) on delete set null,
  signal_id  uuid references docs.signals (id) on delete set null,    -- the commit or message behind it
  role       text not null,              -- 'side' | 'outdated' | 'cause' | 'subject'
  quote      text,
  anchor     jsonb
);
create index on docs.finding_evidence (doc_id);
```

Notes on the choices:

- **`source` and `kind` are text checked in code, not a SQL `check`.** The
  existing `docs.doc_events` and `docs.webhooks` carry
  `check (source in ('github','grafana'))`, so every new connector is a
  migration. Here the list lives in `@markbase/shared/docs` (one definition,
  next to `WEBHOOK_SOURCES`) and the adapter registry refuses unknown values.
- **A document's labels are a query:** open findings joined through
  `finding_evidence.doc_id`. The sidebar's "Needs a look" section, the tab dot
  and the panel count all read that one query, exposed through `useDocAnswer`.
- **`doc_events` stays** as the timeline's table. It only holds events
  already linked to a document, so it cannot be the intake table; the scan
  writes to it from signals when a link is found.
- **Nothing is dropped or retyped.** All five tables are new, so the
  expand-and-contract rule is not in play.

---

## Source adapters

One interface, in `packages/features/findings/src/server/sources/`. An adapter
knows its tool; it never touches claims or findings.

```ts
export interface SignalSource {
  id: SourceId;                                   // 'vault' | 'github' | 'slack'
  /** How much a statement from here outweighs a document. See "Authority". */
  authority: "code" | "document" | "conversation";
  /** Pull sources: everything since the cursor, and the new cursor. */
  pull?(vault: VaultRef, cursor: string | null, budget: Budget): Promise<{ signals: NewSignal[]; cursor: string | null }>;
  /** Push sources: what a verified webhook delivery holds. */
  parse?(delivery: Delivery): NewSignal[];
  /** The text to extract claims from: a document's changed blocks, a diff, a thread. */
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
  `last_received_at`), signals in the last day, how many became findings, and
  the last error from `scan_cursors`. That is where a person sees that Slack
  stopped delivering.
- **`docs.webhooks` generalizes to connections.** Its
  `check (source in ('github','grafana'))` is dropped in favour of the code
  registry, and it gains a nullable `config jsonb` (repository, channels, an
  installation id) for sources that pull. Additive first; the check is dropped
  one release later, per expand-and-contract.
- **The flag.** Webhooks sit behind `runbooks` today. Findings needs the
  GitHub row from Milestone 2, so that row moves behind the findings feature
  instead.

### Authority

Who wins when a signal and a document disagree depends on the source, and
this is the one rule a new connector must declare:

- **code**: what the code does is true. A commit that contradicts a document
  makes the document **outdated**.
- **document**: two documents are peers. A disagreement is a **conflict**,
  unless one supersedes the other (below).
- **conversation**: a chat message is a lead, never a ruling. A Slack thread
  that contradicts a document raises an **outdated** finding worded as a
  question ("A thread on Dec 4 says $39. This says $29."), and it never
  rewrites or outranks a document a person has confirmed.

---

## The hourly scan

One cron, one route, bounded work per run.

- **Schedule.** `0 * * * *` in `apps/web/vercel.json`, calling
  `GET /api/cron/scan-vaults` with the `CRON_SECRET` bearer check, as
  `classify-unread` does. `vercel.json` has no crons today and the manifest
  cannot declare one, so the schedule is added by hand until the manifest
  gains `duties` (see the cards design).
- **Which vaults.** Those with a pending signal or a pull source whose
  `last_run_at` is over an hour old, oldest first. A vault with nothing new
  costs one indexed query.
- **Per vault, in order:**
  1. Take a lock (`pg_try_advisory_xact_lock` on the vault id) so two runs
     never scan one vault at once.
  2. For each pull source: `pull(cursor)`, insert signals
     (`on conflict do nothing`), save the new cursor in the same transaction.
  3. Process pending signals oldest first, each in its own transaction:
     claims, compare, findings, then `state = processed`.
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

### Claims

For each document signal, a model reads the blocks changed since the last
scanned version and returns claims as JSON (`chatJson`, a small model):

```json
[{ "subject": "Pro monthly price", "value": "$29", "quote": "Pro is $29 a month, billed yearly.", "block": 14 }]
```

- Only statements another document could contradict: prices, dates, owners,
  decisions, names of things, whether something exists or is supported.
  Opinions, plans without a decision, and narrative are left out.
- The claims of changed blocks replace that block's earlier claims
  (`retired_at`), so a document that fixed itself stops conflicting.
- A cap per document (30) keeps a long reference page from flooding the table.

### Compare

1. **Retrieve.** For each new claim, existing live claims in the vault with
   the same `fact_key`, or whose `subject` matches by full-text search, or
   that sit in a document the new one links to. No embeddings exist in the
   repo, so Milestone 1 uses Postgres full-text search behind one function,
   `relatedClaims(claim)`. When recall is the problem, that function gains
   pgvector without touching its callers.
2. **Judge.** One model call per pair or small batch, with both quotes, their
   dates, authors, and each document's `status` and `superseded_by`:

   | Verdict | When | Result |
   |---|---|---|
   | `agrees` | same value | merge `fact_key`s; nothing shown |
   | `unrelated` | different fact, scope, time or environment | nothing |
   | `supersedes` | the newer statement replaces the older: the older doc is `deprecated`, or names the newer in `superseded_by`, or the newer is a recorded decision by the older's owner | **Outdated** on the older document, evidence: the newer claim |
   | `conflicts` | everything else where values differ | **Conflict**, one finding for the `fact_key`, evidence: every side |

   When the judge is unsure between the last two, it is a conflict: a person
   picks, and the pick is stored on the `fact_key`.
3. **Dedupe.** `unique (vault_id, kind, fact_key)`: a third document joining an
   existing conflict adds an evidence row, not a second finding.

### Unchecked

No model. A document is unchecked when most of its current text is
agent-written (version history) or it has never been confirmed, and no person
has confirmed it since its last meaningful change. `docStatus` already
computes this as `trust: unverified`; the scan mirrors it into a finding so
the three labels share one query. So every new document starts under
Unchecked and leaves it when a person confirms it (`docs_verifyDoc`), whether
or not it also has a conflict.

### Done when

Against a real Supabase, in the style of `doc-types.live.test.ts`:

1. A new document appears under Unchecked within one scan.
2. Two documents stating different prices produce one conflict finding with
   both quotes; a third document restating one side joins it.
3. A newer decision document makes the older one outdated, not conflicted.
4. Editing the losing passage clears the finding on the next scan.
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
- New: documents with a live claim whose `quote` names the PR number, the sha
  or a changed path.

A commit with no candidates is `skipped` at zero cost. The pair
(signal, document) is recorded so the same commit is never checked against
the same document twice.

### Confirm

An agent reads the diff against only the candidate's matching passages and
answers, per passage: still true, now false, or cannot tell.

- **Now false**: an Outdated finding on the document, evidence = the commit
  signal plus the passage's anchor. N commits against one document collapse
  into one finding with N evidence rows ("Outdated by 4 commits").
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
   for renames and deletions, weak for behaviour changes. Findings from this
   path are stored as low confidence and not shown.

### Conflicts in Milestone 2

A commit never conflicts with a document; code has authority, so the document
is outdated. Document-to-document conflicts keep coming from Milestone 1's
path, and they also re-run when a commit-driven update rewrites a document.

### Resolve

- **Update from these commits**: an agent edit citing each sha. The edit is a
  new document signal, so the next scan re-extracts its claims and clears the
  finding by itself.
- **Still true**: a confirmation recorded at the latest sha
  (`resolution: { confirmed_at_sha }`). Only a later commit that is a
  candidate again reopens it.

### Done when

1. A merged PR that renames a path a document names produces an Outdated
   finding citing the sha, anchored to the passage.
2. A commit touching nothing any document covers or mentions makes no model
   call.
3. Four commits against one document show as one finding with four pieces of
   evidence.
4. "Still true" holds until the next touching commit, then the label returns.
5. Updating the document from the commits clears the finding on the next scan.

---

## What Slack and other connectors change

Nothing in stages 2 to 4. What each needs of its own:

- **A filter before claims.** Most chat is not a statement of fact. The Slack
  adapter's `text()` returns a thread only if a cheap classifier says it holds
  a decision, a date, a number or an owner. Everything else is `skipped`.
- **Scope.** Only channels a person connected to the vault. The signal stores
  a short excerpt and the permalink, not the history.
- **Evidence without a document.** `finding_evidence.signal_id` with a null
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

Inside the documents feature, not a package of its own. Findings are shown in
the documents UI (the tree, the tab strip, the panel) and `docs_readDoc` has to
return them, so a separate feature would need the documents feature to import
it back. Only `docs` is in the released build, too.

```
packages/shared/src/docs/findings.ts        vocabulary, prompts, parsers, what a verdict becomes (pure)
packages/features/docs/src/server/
  findings-store.ts                         every read and write, behind `FindingsStore`
  findings-scan.ts                          the rules: intake, claims, judge, findings, unchecked
  findings.ts                               the scan with real parts; list, confirm, dismiss
packages/features/docs/src/handlers/findings.ts   docs_docFindings, docs_listFindings, docs_dismissFinding
apps/web/src/app/api/cron/scan-vaults/route.ts    the hourly run, behind CRON_SECRET
supabase/migrations/20261207100000_findings.sql   the five tables
```

A second source (GitHub in milestone 2) adds its adapter beside the vault's
intake in `findings-scan.ts`, behind the `SignalSource` name it adds to
`@markbase/shared/docs`.

**As built in milestone 1, and where it is simpler than the text above:**

- Claims are read from the whole document whenever its meaning changes, not
  from its changed blocks only. Formatting-only edits are skipped by comparing
  a hash of `meaningOf`. Per-block extraction is the next cost saving.
- The vault lock is a `locked_until` time on `scan_cursors`, not an advisory
  lock: the server talks to Postgres through PostgREST.
- `claims.anchor` and `finding_evidence.anchor` are not stored yet. Evidence
  carries the quote, which is what the panel highlights by.
- The hourly schedule is not in `vercel.json` yet (the plan question below).
  The route is live and can be called with the cron secret.
- Resolving by editing (an agent rewriting the losing side) is not built.
  A finding closes when the scan sees the disagreement gone, when a person
  confirms the document (unchecked), or when it is dismissed.

- Model calls go through `chatJson` (`@markbase/server/llm`). Extraction and
  the Slack filter use the small default model; the judge and the diff check
  use a stronger one, set by env like `OPENROUTER_MODEL`.
- `docs_readDoc` and `docs_docStatus` include a document's open findings, so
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
- **A finding must have evidence.** A finding with no `finding_evidence` row
  is never written.
- **The pipeline never edits a document.** It only labels. Edits happen when a
  person picks an action, as an attributed agent edit.
- **Private vaults stay private.** Claims and findings carry `vault_id` and
  are read through the same permission check as the document; a conflict
  never quotes a document the viewer cannot open.

---

## Open questions

- Milestone 1's "outdated": confirm it means outdated by a newer document.
- GitHub App (option 1) or mounted-repo diffs (option 2) for Milestone 2?
- Should a conflict between a confirmed document and an unconfirmed one
  default to the confirmed side, or always ask?
- Personal and work documents share vaults today. Does the scan need an
  opt-out folder or property (`findings: off`)?
- Hourly cron on Vercel needs a paid plan for sub-daily schedules; if that is
  a constraint, a GitHub Actions schedule can call the same route.
