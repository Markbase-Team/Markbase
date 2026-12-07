# Cards, lenses and duties: Today as one view on top of documents

Status: draft · 2026-12-03 · not started

Today is the first page a person sees: a list of the few things that need
them, written by an agent that reads the vault all day. Today is also one
feature among several. Conflicts, Runbooks, Deliveries, onboarding and
analytics have the same shape: an agent reads documents and events, writes
records into the vault, and a page draws them. This doc defines that shape
once, so each of them is a package and none of them is a special case.

It builds on what exists: indexed front matter, saved views,
`docs_setProperty` / `docs_updateWhere`, `doc_events`, edit attribution, the
endpoint registry. It replaces the sequencing of
[`core-plugins-and-content.md`](./core-plugins-and-content.md) for this slice,
and it resolves a conflict with *Doc types v2*, which dropped the Today page
on 2026-11-27: today stays a saved view, and a page is a lens drawn over it.

---

## The model in one table

| Concept | What it is | Where it lives | Exists today |
|---|---|---|---|
| **Document** | Markdown with front matter | the vault | yes |
| **View** | A saved query over documents by property | `.markbase/views/<name>.yaml` | yes (`ViewSpec`, `runView`) |
| **Card** | A document with `type: card`: one thing a person must decide, approve, reply to or review | the vault, `cards/` | no |
| **Lens** | A UI that draws the result of a view | a feature package, `contributes.lenses` | no |
| **Duty** | A standing job for an agent: what wakes it, what it reads, what it may write | a feature default, or `.markbase/duties/<name>.yaml` | no |
| **Event** | Something that happened: a doc edit, a mail, an alert, a card solved | `docs.doc_events` (extended) | partly (inbound GitHub and Grafana) |
| **Delivery** | One event plus the verdict a duty gave it | `docs.deliveries` | no |
| **Command** | A declared action with input, permission and undo, callable by a person or an agent | a feature package, `contributes.commands` | partly (endpoint registry) |

A feature is a bundle of these. Today is:

```
view    today        filter { type: card, for: $me, state: open }, sort rank
lens    stack        the boxes on the left, the open card on the right
duty    keep-today   wakes on events and an hourly heartbeat, writes cards
commands             card.solve, card.snooze, card.dismiss, plus each card's options
```

Conflicts is the same with `duty find-contradictions` and `lens compare`.
Onboarding is `duty first-day`, triggered on `vault.created`, writing setup
cards into the same view and drawn by the same lens. Deliveries is
`view deliveries` over the deliveries table with `lens stream`.

---

## Cards

A card is a document, because *Doc types v2* already decided that tasks are
documents and everything needed is front matter, the property index and
views. No card table, no card syntax in the body.

```markdown
---
type: card
for: human:27cde99b-…           # who must act; team:<id> for anyone on a team
kind: decide                     # decide | approve | reply | review | setup | incident
state: open                      # open | solved | snoozed | dismissed. Person-owned, see marks
project: Launch                  # free text; groups and filters
from: agent:sam-codex            # who or what caused it, when not the duty itself
sources:                         # what the card stands on; a card without one is invalid
  - doc: pricing.md
  - doc: launch-plan.md
options:
  - { label: Keep $29, command: docs.setProperty, args: { … }, primary: true }
  - { label: Keep $39, command: docs.setProperty, args: { … } }
rank: 80                         # written by the duty; the view sorts by it
dedupe: price:pro                # one open card per key
produced_by: duty:keep-today     # plus run id, from provenance
---

Launch price: $29 or $39?

- pricing.md says $29, edited Monday by Jessie
- launch-plan.md says $39, edited Tuesday by Codex
- Codex is writing the site copy with $39 right now
```

- The title is the question. The body bullets are the evidence the lens ticks
  in. `options` are commands, so solving a card is a command call with
  provenance and undo, the same for a person and an agent.
- **A card must cite.** A card with no `sources` is kept, flagged in
  `field_warnings` and not shown by the default view. This is the rule the
  experiment showed matters most.
- **Receipts** are appended to the body on solve, with the command result:
  `> Solved 09:31 by Jessie: Kept $29. launch-plan.md fixed, Codex told.`
- **Volume.** About 10 cards a person a day: 2,500 a person a year, well
  inside what the property index is built for.

### Marks: what the person owns

`state`, `snoozed_until` and the person's ordering are *marks*. A duty may
create a card and rewrite its body, evidence and rank, but it never writes a
mark. Enforced in `editDocCrdt`, where field rules are already checked. A
duty that re-runs finds the card by `dedupe` and updates it, so a solved card
is never reopened by a rerun and a dismissed one stays dismissed. This is the
"agent owns what it can regenerate, the person owns what they can't" rule from
`core-plugins-and-content.md`, applied to one record type.

---

## Views and lenses

A view stays what it is: a `ViewSpec` in `.markbase/views/`. It gains one
optional field:

```yaml
# .markbase/views/today.yaml
name: today
title: Today
filter: { type: card, for: $me, state: open }
sort: [{ field: rank, order: desc }]
lens: stack            # which lens draws it; absent: the plain list every view has
```

A **lens** is a React component a feature contributes. It receives the view's
rows and the commands available on them, and nothing else:

```ts
// @markbase/shared/lens
export type LensProps<Row> = {
  rows: Row[];                       // runView output, already permission-filtered
  select(id: string | null): void;   // feeds the agent bar's context
  run(command: CommandCall): Promise<CommandResult>;
};
```

- Lenses do no fetching. Rows come from `useDocAnswer` / `runView`; commands
  go through one dispatcher. That keeps the `ui/` rule (no `fetch`, no
  `next/*`) and makes every lens work in the web app, the desktop app and an
  MCP App card alike.
- The same view can be drawn by more than one lens: `today` as `stack` on a
  desktop, as `next` (one card at a time) on a phone, as a plain list in the
  sidebar.

---

## Duties

A duty is the agent half of a feature. It is declared, not coded:

```yaml
# packages/features/today/duties/keep-today.yaml (shipped default)
id: keep-today
brief: >
  You keep this person's day true. For each open loop you find, check it
  against a second source before you trust it. Write a card only when a person
  must decide, approve, reply or review, and you can cite a source. Otherwise
  close it yourself and leave a receipt, or file it.
wake:
  - event: [doc.edited, mail.received, comment.added, incident.triggered, pr.merged]
  - schedule: hourly
  - before: first_open          # a fuller pass before the person's usual first open
reads: vault                    # scope: vault | folder:<glob> | view:<name>
writes: [card, delivery]        # types it may create; anything else is refused
can:                            # trust per command: propose | ask | act
  docs.setProperty: ask
  card.close: act
  mail.send: ask
budget: { runs_per_day: 200, tokens_per_day: 2_000_000 }
```

- **Wake** reuses the trigger shape from `core-plugins-and-content.md`
  (`id`, config, payload, `dedupeKey`). Events come from the event table;
  schedules are generated into the deploy config (see manifest).
- **Identity.** A run acts as `agent:duty-keep-today@<vault>`, so every edit
  shows in history through the existing attribution.
- **Trust.** `propose` writes a card and nothing else. `ask` runs the command
  only after a person picks the card option. `act` runs it and leaves a receipt.
  A vault can lower a feature's trust, never raise it past the manifest's.
- **Vault duties.** `.markbase/duties/*.yaml` lets a team add its own (the
  "Run an agent" rule action in *Doc types v2*). Only the vault owner can
  change files under `.markbase/`, as v2 already requires.
- **Runs** are records: `docs.duty_runs (duty, vault, trigger, started_at,
  status, tokens, cards_written, error)`. They are the run trace and the cost
  meter, and the Agents page lists them.

### The runner

One worker type, server-side, with no UI:

1. An event lands in `doc_events`, or a schedule fires.
2. The router matches it to duties by `wake`, dedupes by `(duty, dedupeKey)`
   and enqueues a run. Overlapping runs of one duty on one vault are merged.
3. The run is a tool-using agent (Claude Agent SDK) whose tools are the
   existing agent tools, filtered by the duty's `reads`, `writes` and `can`.
   It never gets a database handle, only the same API every agent uses.
4. For each event it writes a **delivery** with a verdict (`needs_you`,
   `handled`, `filed`, `let_go`) and a one-line reason, and for `needs_you` a
   card.

Until the server runner exists, the same duty runs in two places that already
work: the local worker (`run-ticket-worker.ts`) on the person's machine, and
the person's own Claude through a skill and a scheduled task. The duty file is
the same, which is the point of declaring it.

---

## Events and deliveries

- `DocEventKind` grows: `mail.received`, `comment.added`, `card.solved`,
  `card.dismissed`, `vault.created`, `member.joined`. Sources stay
  `webhook-sources.ts` plus the email feature. Every arrival goes through one
  function, `recordEvent`, which is also where outbound subscriptions (gap 6)
  are fanned out.
- `docs.deliveries (event_id, duty, verdict, reason, card_doc_id, overruled_by,
  overruled_at)`. Deliveries are rows, not documents: there are hundreds a
  person a day, and they are a log, not knowledge.
- **Overrule** ("this needed me", "this didn't") writes `overruled_by` and
  appends a line to the duty's learned rules (`.markbase/duties/<id>.learned.md`,
  a normal document the duty reads at the start of every run). Learning stays
  inspectable and editable by a person.

---

## Commands

Card options, the agent bar's action chips and lens buttons are all commands.
The endpoint registry (`@markbase/shared/endpoint`) already turns one
declaration into an HTTP route, an MCP tool, a CLI command and skill text.
Commands extend it with three things it lacks:

- `undo`: either a version restore (the default for document edits) or a
  declared inverse.
- `provenance`: who ran it, from which card, under which duty run.
- `trust`: checked against the caller's duty `can` when the caller is an agent.

`card.solve` is the one generic command: it runs the chosen option's command,
sets `state: solved`, appends the receipt, emits `card.solved`.

---

## Document labels: conflict, outdated, unchecked

How these are computed, stored and scheduled is in
[`findings-pipeline.md`](./findings-pipeline.md), which replaces the storage
sketch below (`doc_findings`, `doc_claims`) with signals, claims, findings and
evidence, and splits the work into two milestones.

Cards are what a person must do. Labels are what is wrong with a document,
shown wherever the document appears: the sidebar list, the open document, a
view's rows, an agent's read. They are *Doc types v2* computed values, never
front matter, so nobody can type one in or hide one.

Each label has the same shape: a cheap, deterministic **candidate** step that
runs on every event, and, only where needed, a **confirm** step by a duty
that reads the evidence and anchors the finding to a passage. Only confirmed
findings are shown. Every finding stores a "how it was found" line, which the
Findings panel shows, so a person can see why the label is there.

### Outdated by N commits

1. **Event.** A `pr.merged` or `commit.pushed` arrives through the GitHub
   webhook into `doc_events`, with the paths it changed.
2. **Candidate (SQL, no model).** A document is *touched* when the event is
   later than the document's `last_meaningful_change` (or its last
   confirmation at a sha) and either a changed path matches its `covers`
   globs, or the document's text mentions the PR number, the sha, or a changed
   path. `resolve-events.ts` already does the covers and mention matching.
   Touched is stored, never shown: most commits do not make a doc wrong.
3. **Confirm (duty `check-drift`).** For each touched document, an agent
   reads the diff against only the passages that mention those paths or PRs,
   and decides whether a statement there is now false. If yes, it writes a
   finding anchored to each false passage with its sha. If no, it records
   "checked at <sha>" so the same commit is never checked twice.
4. **N** is the number of confirmed commits since the last meaningful change
   or the last confirmation.
5. **Resolve.** *Update from these commits* is an agent edit citing each sha,
   which moves `last_meaningful_change` and clears the finding. *Still true*
   writes a confirmation at the latest sha; only a later touching commit can
   bring the label back.

Cost: only touched documents reach a model, and only their matching
passages. Without `covers` (every document in the experiment), mentions carry
it; the duty may propose `covers` globs, which the owner accepts.

### Conflict

1. **Claims.** On each meaningful edit, a duty extracts claims from the
   changed blocks only: `docs.doc_claims (doc_id, fact_key, value, anchor,
   version, extracted_at)`. A claim is one checkable statement, for example
   `today.page_exists = false`.
2. **Same fact.** A new claim's key is matched to existing keys by embedding
   similarity, then confirmed by the model, so differently worded statements
   of one fact share one `fact_key`.
3. **Candidate.** Two documents hold the same `fact_key` with different
   values.
4. **Confirm (judge).** A model rules out legitimate differences: one side is
   `deprecated` or names the other in `superseded_by`; the statements are
   scoped to different times or environments; a later edit by the same person
   is a change of mind recorded in the same doc. What remains is a conflict.
5. **One finding per fact.** The finding is keyed by `fact_key` and lists
   every side with its quote, author and date. Every document holding a side
   shows it.
6. **Resolve.** Choosing a side edits the other documents (or labels them
   `contradicted` if the person prefers to leave them), and stores the
   resolution on the `fact_key`, so a future document restating the losing
   value is flagged at once.

### Unchecked

1. **Deterministic, no model.** From the CRDT version history
   (`versions.ts`: author, agents, mixed), the share of the current text
   written by agents; from `doc_confirmations`, whether a person confirmed it
   after `last_meaningful_change`. `docStatus` already computes this as
   `trust: unverified`.
2. **Label** when the text is mostly agent-written and `trust` is
   `unverified`. Ranked by how much others rely on it: agent reads in the last
   7 days (`user_analytics_doc_reads`) and inbound links.
3. **Resolve.** `docs_verifyDoc`, which exists, records the confirmation.

### Ranking the "Needs a look" section

The sidebar shows two sections: **Needs a look** (every document with an
open finding) and **All documents** (the normal vault tree, folded to one
line by default). Inside Needs a look the order is: worst finding first
(conflict, then outdated, then unchecked), then agent and human reads in the
last 7 days, then inbound links. Documents whose `owner` is the viewer come
first within a tie. The filter chips narrow this section only.

- **Stored** in `docs.doc_findings (doc_id, kind, fact_key, evidence jsonb,
  anchor, found_by, found_at, resolved_by, resolved_at, resolution)`. One row
  per document per finding; a conflict is one `fact_key` shared by every
  document it involves, so resolving it once clears it everywhere.
- **Anchored** to the passage (a CRDT anchor, as in the surface contract), so
  the editor can mark the exact lines and put the commit sha beside them.
- **Resolved** by a command, like a card option: update from the commits
  (an agent edit citing each sha), confirm it is still true (a confirmation at
  that commit; the label returns only if a later commit touches it again), or
  keep one side of a conflict (the other documents are labelled `contradicted`
  until someone changes them).
- **Agents see labels too.** `docs_readDoc` and `docs_docStatus` return the
  open findings, so an agent reading an outdated runbook is told so before it
  acts on it.
- A finding that needs a person also becomes a card for the doc's `owner`,
  with the same `dedupe` as the finding. The card and the label are one fact
  shown in two places.

**Where labels show in the docs UI.** Nothing is restructured; labels are
added to the surfaces that exist in `packages/features/docs/src/ui`:

- `vault-tree.tsx`: each document row gets its marks at the right (the
  outdated mark carries the commit count). Vault and folder rows get a rolled-up
  count of labelled documents under them, so a shut folder still says something
  is wrong inside.
- `docs-sidebar.tsx`: two sections. *Needs a look* lists flagged documents
  flat, each with its vault and folder as a second line, ranked as above.
  *All documents* is the existing tree, folded by default. Filter chips under
  the search field (Conflicts, Outdated, Unchecked) narrow the first section.
- `open-doc-tabs.tsx`: a tab carries the mark of its most serious label.
- `panel-tabs.ts`: `PanelTab` gains `"findings"`, first in the panel tab bar,
  with the count of open findings. It holds the commits, the quoted sides of a
  conflict and the actions; Timeline, Analytics, Comments and History stay as
  they are.
- The document view shows the markdown and nothing else: no byline, no
  status, no label chips, no inline notes. What Markbase knows about the
  document lives in the panel. Findings lists the findings first, then an
  *About this document* block at the bottom (where it lives, who wrote it,
  last edit, last check by a person, reads). Hovering or focusing a finding lights the
  passages it is anchored to; leaving it clears them. The text a person reads
  is never decorated by default.

---

## The agent bar

The agent bar is shell, not a feature, like the rail. It has three parts:

- A **context** (the surface contract's `SurfaceContext`: the selected card or
  document, or the whole vault).
- **Action chips**: the commands available on the selected record, plus up to
  three that a duty suggested for it (stored on the card as `suggest:`).
- **A conversation** with the person's agent, where a run shows as steps,
  result and changed files with Undo.

It is mounted once in the dashboard layout. Lenses feed it through
`select(id)`. Nothing in a feature package renders its own chat.

**It is summoned, not docked.** At rest it is a pill floating at the bottom
center of the content, over nothing the page needs: pages keep bottom padding
for it. It opens into the bar on a click or Cmd/Ctrl+K (one shell-level
shortcut, registered once in the layout), and closes on Esc or its close
button, keeping the conversation. While closed it still reports:

- **Working:** the current step's text and a spinner, so a run started from a
  card or a finding is visible without opening anything.
- **Done:** the receipt for a few seconds, then back to rest.
- **Speaking:** what the agent is saying, typed out.
- **Alarm:** black, for an incident, until someone looks.

It never opens by itself; a person decides when to bring it up.

---

## Manifest

`FeatureManifest.contributes` gains five fields. Each is generated or loaded
the way `app` and `sidebar` are today.

| Field | Shape | Generated into |
|---|---|---|
| `lenses` | `[{ id, export: "./ui/lenses/stack" }]` | `FEATURE_LENSES` map, like `FEATURE_SIDEBAR_SLOTS` |
| `views` | `["./views/today.yaml"]` | copied into a new vault's `.markbase/views/` on first use |
| `duties` | `["./duties/keep-today.yaml"]` | registered with the router; `schedule` wakes become deploy crons |
| `commands` | `"./commands"` (an endpoint-registry module) | routes, MCP tools, CLI, skill |
| `events` | `["mail.received"]` | added to the router's accepted kinds |

`migrations` stays out of the manifest: migrations live in
`supabase/migrations/` and follow the expand-and-contract rule in AGENTS.md.

`requires` keeps working: Today requires `docs`; a mail-reading duty requires
`email`.

---

## Today's existing package

`packages/features/today` is a Postgres `today_todos` table with no agent and
no vault file. The new Today does not read it.

1. New Today ships behind the feature flag, reading `type: card` documents.
2. A one-time import turns each open `today_todos` row into a card document
   with `kind: review`, `from: human:<owner>`.
3. The old routes stop reading and writing the table in a release.
4. The table is dropped one release after that, per expand-and-contract.

---

## Order of work

Each step ships on its own and is useful without the next.

1. **Cards and the stack lens on existing pieces.** `type: card` documents,
   the `today` view with a `lens` field, the stack lens, `card.solve` as a
   command over `docs_setProperty`. Cards are written by the person's own
   Claude through a `keep-today` skill run on a schedule. No new runtime.
2. **Onboarding as a duty.** `first-day` on `vault.created` and on first
   connector use, writing setup cards into the same view. Fixes the empty
   account a Claude-connector signup lands on today.
3. **Events, deliveries, overrule.** Extended `DocEventKind`, `recordEvent`,
   the deliveries table, the Deliveries lens, `.learned.md`.
4. **The server runner.** Router, `duty_runs`, budgets, Agent SDK runs with
   filtered tools. Attention's `classify-unread` becomes a duty and its cron is
   finally scheduled.
5. **Manifest fields and commands with undo.** Moves Today, then Conflicts,
   onto the declared shape. Conflicts is the test that nothing in step 1 to 4
   was Today-specific.
6. **Team layer.** Core `owner` filled in, per-person read marks (the
   missing "changed since you last read it"), `for: team:<id>`, and the cap on
   team cards a day.

---

## What the vault experiment showed (2026-12-03)

An agent was run by hand through the MCP tools over two of the maintainer's
vaults (57 documents, 20 tool calls, no writes) with the `keep-today` brief.

- **The useful cards came from crossing a document with a second source.**
  A status table that said "waiting on CI" was wrong by four merged PRs; only
  git showed it. Summaries of single documents produced nothing worth a card.
- **"An agent wrote it and nobody checked it"** (from `docs_docTimeline`) gave
  the cleanest card with no inference at all.
- **Every document's properties were empty.** No owner, due date or type, so
  the agent could not route cards to people. Core fields are the precondition
  for the team layer, not a nice-to-have.
- **No per-person read state exists**, so "changed since you last read it"
  could not be computed.
- **Personal and work documents share vaults.** A duty needs a rule for what
  it may surface on a page other people can see.
- **Reading a whole vault each time does not scale.** Duties must run on the
  event and the documents it links to, with the full pass only before first
  open.

## Open questions

- Card files: one folder per day (`cards/2026-12-03/…`) or one flat folder with
  a `created` property? Flat keeps links stable when a card carries over.
- Does `for: team:<id>` show the card to everyone, or does the duty pick one
  person from `owner`?
- Server runner on Vercel (queue plus `maxDuration` limits) or a separate
  worker service? Runs can exceed 300 seconds.
- Is the hourly heartbeat per vault affordable at team scale, or does it run
  only for vaults with an active person that day?
