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

### 3. Claude Code knows what is in the vault

The desktop app already installs Claude Code hooks (`audit-hooks.ts`). Add a
`SessionStart` hook that prints one short line of context: the person's
vaults and newest document titles, so "continue the dark mode work" lands on
the right document. It must never slow or break a session: a short timeout,
silent when signed out or offline.

- **Unit**
  - The installer adds the hook once, keeps other hooks, runs twice without
    adding it again, and leaves an unreadable file alone (extends
    `audit-hooks` tests).
  - The context line: lists at most N titles, is empty when signed out, empty
    on a network error or timeout, and never prints a key.
- **E2E, DMG**: install the built app; check `~/.claude/settings.json` gained
  exactly one `SessionStart` entry; with "PRD: Dark mode" in the vault, run
  `claude -p "continue the dark mode work"` in an empty folder and check it
  read that document. Uninstall path: signing out leaves the hook silent.
- **E2E, website**: a person who connected Claude Code from the website (no
  app, no hook) runs the same sessions without errors, and the step-1
  instructions still find the document by search. Records that the hook is
  desktop only.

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

## Status

| Step | PR | Unit | E2E web | E2E DMG | In production |
|---|---|---|---|---|---|
| 1. Instructions | | | | | |
| 2. Starters | | | | | |
| 3. SessionStart hook | | | | | |
| 4. Try this next | | | | | |
| 5. Ask Claude | | | | | |
| 6. Email | | | | | |
