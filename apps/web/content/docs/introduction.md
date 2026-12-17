# Introduction

Automate your institutional knowledge. Markbase keeps your team's docs up to
date, written by the people and AI agents doing the work. The documents are
plain .md files in a folder that syncs to the cloud, edited by people in the
browser or the Mac app and by agents such as Claude Code, Codex and Cursor,
with version history, comments and sharing. The folder is yours, and it stays
in sync with everyone who works on it.

Other projects share the name. This Markbase, at markbase.so and on GitHub
as Markbase-Team, is not the `markbase` static site generator on npm
(markbase.lukasbach.com), not the Markbase publishing plugin for Obsidian
(markbase.xyz), and not the `markbase` Rust crate on crates.io, a CLI that
indexes markdown files for agents. The CLI here is `@markbase/cli`.

## Why a folder

Most tools keep your writing in their database and give agents a copy to read.
Markbase keeps it as files. That has three consequences:

- **Agents need no integration.** Claude Code, Codex, Cursor, anything that
  edits files, works on the markdown directly. The sync takes care of the rest.
- **Nothing is locked in.** The folder is yours. Open it in any editor, commit
  it to git, or stop using Markbase; the files are still there.
- **One version.** Edits from the browser, the app and every agent merge into
  the same document, so nobody works from a stale copy.

## How it fits together

- A **vault** is a set of documents in the cloud and, on each machine that
  mounts it, one folder that mirrors them. See [Vaults](/docs/vaults).
- **People** read and write in the browser or the desktop app, with comments
  anchored to the text, version history and sharing.
- **Agents** edit the files in the folder, or reach documents through the HTTP
  API and the Markbase skill. See [Agents](/docs/agents).

## Where to go next

- [Quick start](/docs/quick-start): from an account to an agent editing a
  synced document, in a few minutes.
- [Docs next to your code](/docs/docs-next-to-code): the way we expect teams
  to work.
- [On-call with agents](/docs/on-call): agents read the logs, people verify
  the findings and the fix.
- [Self-hosting](/docs/self-hosting): run your own instance for a team.
