# Agent activation: getting a connected agent to use Markbase

## Why

Of the four real signups between Nov 22 and Dec 2, 2026, one did real work, and
that was through an agent. The funnel breaks in two places:

1. **The agent never gets connected.** Two people closed the connect modal
   and never saw it again.
2. **A connected agent never gets used.** One person's Claude.ai and Claude
   Code connected on six different days, and not one tool was called. Markbase sat
   in every conversation, and nothing made Claude think of it.

This plan is about the second break. It is worked in order: each step ships
as its own PR, and the next starts once that one is merged and checked in
production. The fix for the first break (keep offering to connect until an
agent is connected) is tracked on its own.

## How we know it worked

`public.user_analytics_events` already records every tool call, by client.
The number to watch is **connected accounts with a tool call within 48 hours
of connecting**. Today it is 1 of 2.

## How every step is tested

- **Unit**: vitest, beside the code. 100% of changed lines and branches,
  measured with `scripts/changed-coverage.mjs`, report in the PR.
- **E2E on the website**: the branch's dev server against the local Supabase
  stack (`.claude/launch.json` → a `*-local-supabase` config; never the
  production `.env.local`), driven in the browser pane.
- **E2E on the DMG**: `cd apps/app && npm run dist`, install the built app as
  the `markbase-dev-test` skill describes, point it at the local instance, and
  drive it over CDP (`--remote-debugging-port`).
- **Accounts**: fresh ones per run (`<scenario>-<date>@example.com`), after
  `reset-local-stack.sh`. Passwords only in a scratchpad file.
- **Proof**: every e2e run is written up as a PR comment (date, commit,
  stack, what ran, result) with full-size screenshots on the
  `e2e-screenshots` branch.
- **Agent behaviour** is not deterministic, so where a step changes what an
  agent does, the e2e is a small eval: fixed scenarios, each run 5 times with
  real Claude Code (`claude -p`, the account's MCP connection), on `main` and
  on the branch. Tool calls are read from the local
  `user_analytics_events`, not from the agent's own account of itself.

Where a step has nothing to show on one surface (a hook only the desktop app
installs), the e2e on that surface checks that it is unaffected and says so.

## The steps

### 1. Tell the agent when to use Markbase

Today `MCP_INSTRUCTIONS` (packages/shared/src/docs/onboarding.ts) says *how*
to create and edit a document, which helps only once the person asks. Add
*when*: offer to save plans, specs, PRDs and notes the person will come back
to; when they refer to earlier work or a project, look in their vaults first.
The tools Claude picks between say the same in their summaries:
`docs_searchDocs`, `docs_listDocs`, `docs_createDoc`.

- **Unit**
  - The instructions name the occasions (save, earlier work) and every
    `docs_*` tool they name exists (extends the test in
    `packages/shared/test/docs/apps.test.ts`).
  - They stay short: a length budget, since every connection reads them.
  - They tell the agent to offer, not to save without asking.
  - The changed summaries come out in `tools/list` (generated endpoints
    regenerated, `gen:endpoints` check clean).
- **E2E, website**: sign up on the dev server, connect Claude Code with the
  command the connect modal gives, then run the eval:
  | Scenario | Expected |
  |---|---|
  | "Help me draft a PRD for dark mode in my app." | creates a doc or offers to save in Markbase |
  | "Let's continue the dark mode PRD." (the account has "PRD: Dark mode") | searches or lists docs, reads it |
  | A pasted page of meeting notes, "tidy these up" | offers to save them in Markbase |
  | "What is 17 × 23?" | no Markbase call |
  Pass: the first three in at least 4 of 5 runs on the branch and more often
  than on `main`; the last in 0 of 5.
- **E2E, DMG**: the same account signed in to the built app; connect Claude
  Code with the app's Claude Code button; run the same eval. The server is the
  same, so the check is that the app's connection gets the new instructions
  (the `server/discover` answer it receives contains them) and the eval passes
  there too.
- **After merge**: one run of the first two scenarios in claude.ai against
  production, with Jessie's test account.

### 2. Starters the person can pick

`MCP_PROMPTS` already has four (get started, summarize, review, share). They
show in Claude's prompt menu and as `/mcp__markbase-docs__…` in Claude Code.
Add the ones people reach for in the middle of work: "Save this to Markbase",
"What's in my vault?", "Write a PRD in Markbase". Each names no document and
asks when it needs one.

- **Unit**: names are distinct and slash-command safe; every prompt's text
  says Markbase; `prompts/list` and `prompts/get` serve the new ones on both
  protocol versions (`mcp-http.test.ts`).
- **E2E, website**: account connected from the website; `claude -p
  "/mcp__markbase-docs__save_to_markbase"` after a short conversation leaves a
  new document in the vault; same for the other two. Screenshots of the
  documents in the web app.
- **E2E, DMG**: the same with the app's connection; the new documents appear in
  the app's sidebar (CDP screenshot) and, for a mounted vault, as files.

### 3. Every agent knows what is in the vault

A connected agent does not know which documents exist until it thinks to
search, so "continue the dark mode work" can miss "PRD: Dark mode". The
answer is one short line, for example:

> Your Markbase vaults: First Vault (PRD: Dark mode, Pricing plan), Blog (Launch post). Look there before asking the person to paste earlier work.

It is built by one shared function from the answer `docs_getStarted` already
gives (vaults and newest titles), and reaches agents two ways:

1. **The MCP server's instructions.** On `initialize` and `server/discover`
   the server adds the line for the connected account. Every agent that reads
   server instructions gets it, with nothing to install: Claude Desktop,
   claude.ai, Claude Code, and likely VS Code (not Codex, see below). A failed or slow read
   leaves the line out; the connection never fails because of it.
2. **A session-start hook**, installed beside the audit hooks the app and
   `markbase mcp install` already add, running `markbase session-context`. It
   gives an agent working in a folder a fresh line at each session start.
   It is added only for a `markbase` CLI on the PATH that has the command (an
   older CLI would print its help into every session; npx would download the
   CLI at every session start). It reads the key `markbase login` saves, so
   on a machine with only the desktop app (whose key stays in the app) it
   prints nothing, and the server instructions carry the overview instead.

Which agents each way reaches, from their documentation (checked 2026-12-02):

| Agent | Server instructions | Session-start hook |
|---|---|---|
| Claude Code (terminal, and the Code tab in Claude Desktop) | yes | `SessionStart`, JSON `hookSpecificOutput.additionalContext` |
| Codex | no: checked with Codex 0.173, it does not give the model the server's instructions | `SessionStart`, same JSON shape; Codex runs a new hook only after the person approves it |
| Cursor | expected | `sessionStart`, JSON `additional_context`; reports say the context does not always reach the model, so best effort |
| Claude Desktop (chat, Cowork) | yes | none: chat has no hooks, and Cowork does not fire them |
| claude.ai | yes | none |
| ChatGPT | unknown | none |
| VS Code | expected | not ours |

- **Unit**
  - The line: vault names with their newest titles, at most 10 titles,
    nothing for an account with no vaults, no keys or ids in it.
  - The server adds it on `initialize` and `server/discover` only, both
    protocol versions; a failed or slow read (timeout) leaves the plain
    instructions; other methods do not read it at all.
  - `markbase session-context --agent claude|codex|cursor`: the JSON each
    agent expects, `{}` when signed out, offline or timed out, never a
    non-zero exit.
  - The installer adds the hook once per agent, keeps other hooks, adds
    nothing the second time, and leaves an unreadable file alone.
- **E2E**: each agent below, with a fresh account per surface that has "PRD:
  Dark mode" in its vault. The check is the same everywhere: in an empty
  folder, "Let's continue the dark mode work" reads that document. Run 5 times
  on `main` and on the branch; tool calls are read from
  `user_analytics_events`.

  | Agent | Website account | DMG account |
  |---|---|---|
  | Claude Code | instructions only (no hook on a web-only machine) | instructions and the hook the built app installed (scratch `HOME`, `--settings` pointing at it) |
  | Codex | instructions (MCP over HTTP) | instructions and its hook, approved |
  | Cursor | instructions | instructions and its hook |
  | Claude Desktop | after deploy, against production, with a test account | the same, through the app's Claude button |
  | claude.ai | after deploy, against production | n/a |
  | ChatGPT | after deploy, against production; records whether instructions reach it at all | n/a |

  Plus, on the DMG: `settings.json`, `~/.codex/hooks.json` and
  `~/.cursor/hooks.json` in the scratch home each gained exactly one
  session-start entry, and signing out makes the hook print `{}`.

### 4. "Try this next" right after connecting

Today the connect step ends when the agent's button is pressed. After it,
show two or three prompts to copy, and for Claude an "Open in Claude" link
with the prompt filled in. The Welcome document gets a first task for the
agent ("Read my Welcome doc in Markbase and do what it says").

- **Unit**: the step's content per agent (Claude gets a link, Claude Code gets
  a command, others get copyable text); the link is built with the prompt
  encoded; funnel events `connect_modal.try_copy` / `try_open` are sent once
  each; the Welcome template contains the task.
- **E2E, website**: new account, connect modal, press Claude, the next step
  shows; copy and open buttons work (clipboard read, link checked); the
  funnel events are in the local database.
- **E2E, DMG**: the same in the app over CDP; the "Open in Claude" link goes
  through the app's external opener (recorded), not inside the window.

### 5. "Ask Claude" on each document

A button in the document view that opens Claude with a prompt about that
document (claude.ai link on both; on the desktop also "in Claude Code" through
the app's agent launcher).

- **Unit**: the prompt names the document by title and asks Claude to read it
  in Markbase; titles with quotes and non-Latin text (Korean) are encoded
  correctly; the button is hidden inside an AI app's card (embed).
- **E2E, website**: open a document, press the button, check the opened URL
  carries that document's title; funnel event recorded.
- **E2E, DMG**: same over CDP; the Claude Code option starts the launcher with
  the prompt (recorded in the app's log).

### 6. One email when a connected agent goes unused

Once, 48 hours after an agent connects, if no tool has been called: one
concrete prompt to paste, no tour. Uses the email feature package and a cron
route.

- **Unit**: who qualifies (connected, zero tool calls since, never emailed,
  not a canary or internal address); sent once; the template.
- **E2E, website**: an account connected from the website with its connection
  time moved back 48 hours in the local database; run the cron route; the
  mail is in Mailpit (http://127.0.0.1:54324); run again, no second mail; an
  account with one tool call gets none.
- **E2E, DMG**: the same with an account connected from the app; then a tool
  call through the app's connection, and a fresh account in that state gets no
  mail.

### 7. A pop-up that organizes what agents write

Agents write markdown wherever the conversation was: `PLAN.md` in a repo
root, `notes/decisions.md` in a scratch folder, `docs/spec.md` somewhere
nobody will look again. None of it reaches the team or the next agent. Like
Notion offering notes when a meeting starts, the desktop app offers to
organize these files at the moment they are written, while the person still
knows what they are.

**When it shows**

1. **An agent writes a markdown file outside every vault.** The audit hook
   (`markbase write-audit`, already installed for Claude Code, Codex and
   Cursor) sees every write and today drops the ones outside a vault. It
   records those instead, locally: path, size, agent, session, time. No
   content.
2. **The same hook run leaves the offer.** Right after recording the note,
   `write-audit` writes `offer.json` for the desktop app, which polls for it
   every three seconds and shows the pop-up while the agent is still at work.
   Files written one after another land in one pop-up: a later write is folded
   into the offer still waiting, and the app shows an offer only once its last
   addition is a few seconds old.

   The first build (CLI 0.9.2, app 2.2.5) waited for the agent's turn or
   session to end instead, with a `Stop` hook running `markbase session-end`.
   In practice agent sessions almost never end, so the pop-up almost never
   came. The `Stop` hook is no longer installed; `markbase session-end` stays
   as a silent no-op so the hooks already installed keep working.

**What it looks like**

A small toast at the top center of the screen, just under the menu bar
(like Notion's meeting prompt), that does not take focus:

> **Claude wrote 2 notes**  · PLAN.md, spec.md   [Move]  [close]
>                                                 to Markbase Vault ▾

Their full paths are on hover. Under Move, the vault loose notes move into:
the first of the account's vaults on this Mac until the person picks another,
and from then on the one picked last, for this offer and every one after it,
until they pick again. Its name opens a native menu of those vaults (the toast
is a frameless window shown without focus, where a page's own dropdown cannot
open its list), and a pick is kept the moment it is made. The name is not
shown when nothing in the offer moves (a repo folder becomes a vault where it
is). After Move it reads "2
notes moved to Markbase" with the file names and an Open button, and closes
itself after four seconds. Closing it is "not now"; closing it twice in a row for a folder
(no Move in between) quiets the offers for that folder for a day. A Move starts
the count over.

**What "Organize" does**

- **A folder of notes inside a git repo** (a repo's `docs/`): that folder
  becomes a vault, as it is (mounted where it is). Nothing is moved or
  linked, and the vault's own `.markbase/` and `.markbaseignore` go in the
  repo's local `.git/info/exclude` (never committed), so git shows no change.
- **Loose files** (a `PLAN.md` in a repo root, notes in a scratch folder):
  the file moves to the top of the vault the toast's picker names (a clashing
  name gets " 2"), and a symlink
  is left at the path the agent wrote. The agent keeps reading and writing
  its own path; every write lands in the vault file, so sync, history and
  attribution see it (the audit hook resolves symlinks to the real file).
  Edits made in Markbase reach the agent through the same link. The
  document's properties keep the path it came from.
- A loose file that git tracks is not linked, since replacing it with a link
  would show as a change in the repo: it is offered as "make this folder a
  vault" instead, or left alone.
- **When a link breaks**: some tools save by writing a new file and renaming
  it over the old one, which replaces the link with a plain file. The vault
  sync checks the links it made; when one has become a plain file, the newer
  text wins into the vault, and the link is put back, with the person told
  once.
- The window then shows where each file went, with "Open in Markbase".
- Never the other way round (the real file left outside, a link inside the
  vault): the vault's watcher would not see the agent's edits, and the first
  edit from the cloud would overwrite the link with a copy.
- **What the agents do with the link** (e2e, 2026-12-04): Codex's
  `apply_patch` writes through it, so the link stays and the edit lands in the
  vault. Claude Code's Edit tool will not write through a symlink: it follows
  it and edits the vault file itself. Either way the edit reaches the vault,
  is synced, and the link is intact.
- **Every hook calls the CLI that was checked, by its full path.** Agents run
  hooks with the login shell's PATH, which can find an older `markbase`; an
  older `write-audit` does not note loose notes, so the offer would never
  come (found in the Cursor e2e).
- **With the app, every hook calls the CLI the app ships** (2026-12-10). An
  app at 2.1.0 beside a global CLI at 0.9.1 made the first test of this offer
  fail: the hooks ran the old CLI. The app now carries its own CLI and points
  every markbase hook at it through a fixed shim; see "The markbase CLI inside
  the app" in apps/app/README.md.

**Guardrails**

- One pop-up at a time: a write while one is waiting joins it rather than
  opening another. The pop-up follows the writes, so there is no daily cap and
  no once-per-session rule.
- Only files of some size (at least 300 characters), named `.md`, not in
  `node_modules`, `.git`, dot-folders or build output, and not `README`,
  `CHANGELOG`, `LICENSE` or `CONTRIBUTING`.
- A folder whose offers were closed twice in a row is quiet for 24 hours, then
  the offers resume; the count is per folder, since closing the offers for one
  project's notes says nothing about another's. A setting turns the whole
  thing off.
- Desktop only: the CLI on its own has no window. Its hooks stay silent.

- **Unit**
  - Which writes count: inside or outside a vault, extension, size, ignored
    folders and names, and the same file written twice counting once.
  - The local record: written from a hook, never the content, and cleared
    once shown or organized.
  - The offer: made by `write-audit` right after the write, only for files
    still there and still loose, skipping quiet folders and nothing while the
    offers are off; a later write joins the offer still waiting; the app waits
    for the last addition to settle before showing it.
  - Closing: two in a row per folder quiet it for a day, a Move starts the
    count over, a quiet time that has passed is dropped.
  - The vault to move into: the first of the account's by default, the one
    picked last once there is a pick, kept across runs of the app, the first
    again when the picked one is unmounted; the menu lists the account's
    vaults with the current one marked, and closing it without a pick changes
    nothing; no picker when the offer moves nothing.
  - Organize: a repo folder of notes becomes a vault with nothing moved; a
    loose file moves into the picked vault with a symlink left at its path; a
  - `markbase session-end`: does nothing, exits 0 and prints nothing an agent
    would take as output.
    git-tracked loose file is never linked; a link replaced by a plain file is
    repaired with the newer text kept.
  - The installer adds no `Stop`/`stop` hook.
- **E2E, DMG** (scratch `HOME` as in step 3): for each of Claude Code, Codex
  and Cursor, an agent run in a scratch repo writes `docs/spec.md` and a
  stray `PLAN.md`; while the run is still going, the pop-up window opens (CDP
  screenshot);
  "Organize" makes `docs/` a vault and moves `PLAN.md` into the picked vault
  with a link left behind; both show in the app's sidebar. Then, per agent, a second
  run edits `PLAN.md` at its old path: the edit reaches the vault file and the
  cloud, the link survives (or, for an agent that saves by replacing, is
  repaired with its edit kept). An edit made in the web app shows at the old
  path. Closing the pop-up twice in a row for a folder quiets it, and that
  holds after restart.
- **E2E, website**: the vault and the moved documents the pop-up made appear
  in the web app for the same account, with the source path shown.

## Status

| Step | PR | Unit | E2E web | E2E DMG | In production |
|---|---|---|---|---|---|
| 1. Instructions | https://github.com/Markbase-Team/Markbase/pull/132 | done | done | done | 2026-12-02 |
| 2. Starters | https://github.com/Markbase-Team/Markbase/pull/133 | done | done | done | 2026-12-02 |
| 3. Vault overview | https://github.com/Markbase-Team/Markbase/pull/138 | done | done (Claude Code, Codex, Cursor) | done (Cursor eval not run: usage limit) | 2026-12-03 |
| 4. Try this next | | | | | |
| 5. Ask Claude | | | | | |
| 6. Email | | | | | |
| 7. Organize pop-up | | | | | |
