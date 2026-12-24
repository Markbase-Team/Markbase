`CLAUDE.md` is the instruction file Claude Code reads at the start of every session. `AGENTS.md` is the same idea as an open convention that Codex, Cursor, GitHub Copilot and many other coding agents read. If you only use Claude Code, `CLAUDE.md` is enough. If anyone on the team uses another agent, write `AGENTS.md` and have `CLAUDE.md` import it, so every agent follows one set of rules.

## At a glance

| | CLAUDE.md | AGENTS.md |
|---|---|---|
| Read by | Claude Code | Codex, Cursor, GitHub Copilot and many other agents |
| Where | Repository root and subfolders, plus `~/.claude/CLAUDE.md` for you alone | Repository root and subfolders |
| Format | Plain markdown | Plain markdown |
| Pull in other files | `@path/to/file` imports | No standard import; link to files and ask the agent to read them |
| Who defines it | Anthropic | An open convention shared across tools |

Both are ordinary markdown with no required sections. Agents read the file closest to the code they are working on, so a subfolder can have its own file for rules that only apply there.

## The setup that works for both

Keep the rules in `AGENTS.md` and make `CLAUDE.md` a one-line pointer:

```
@AGENTS.md
```

Claude Code follows the import and reads `AGENTS.md`. Every other agent reads `AGENTS.md` directly. There is one file to maintain, and nobody's agent works from stale rules because someone updated the other copy. This is how the Markbase repository itself is set up.

If you have Claude-specific instructions, add them to `CLAUDE.md` below the import. Keep the shared rules in `AGENTS.md`.

## What to put in it

- **Commands.** How to install, build, test and lint. Agents run these constantly and guess badly.
- **Rules that aren't obvious from the code.** "Never edit files in `src/generated`." "Migrations drop a column one release after the last reader." The ones that broke production once.
- **Where things live.** A few lines on the layout, so the agent doesn't search the whole repository every session.
- **The one way to do common things.** Our `AGENTS.md` has a table of shared helpers, such as how to check the platform or call the API, so agents don't write a fresh copy of each.

## What to keep out of it

Both files are loaded into every session, so everything in them costs context and competes for attention.

- **The current plan.** It changes weekly. Put it in its own document and link to it.
- **Decisions and their history.** Valuable, but long. A decisions document the agent opens when needed works better.
- **Anything private.** Both files are committed and read by every agent, so leave out keys, customer names and personal notes.

A useful test: if a line would still be true in three months and the agent would get it wrong without it, it belongs. Otherwise link to it.

## When the instructions outgrow one file

Instruction files suit rules. They suit poorly the things agents also need that change every day: the plan, the decisions, the runbooks, the notes from yesterday's session. Those need to be edited by several agents and people, read by agents outside the repository, and reviewed when an agent rewrites them.

That is what a Markbase vault is for. Keep `AGENTS.md` short and point it at documents in the vault: *"Before starting, read the plan in the Markbase vault."* Claude Code, Codex and Cursor reach the vault as a folder on disk; Claude and ChatGPT reach it over MCP at `markbase.so/mcp`. Every edit is credited to the agent that made it. More in [shared memory for AI agents](/blog/shared-memory-for-ai-agents).

## Set up both in two minutes

1. Rename or copy your existing `CLAUDE.md` to `AGENTS.md`.
2. Replace the contents of `CLAUDE.md` with the single line `@AGENTS.md`.
3. Move the current plan and long history out into their own documents, and link to them.
4. Ask each agent you use to summarize the rules it loaded, to check it read them.

## Frequently asked questions

### What is the difference between CLAUDE.md and AGENTS.md?

They do the same job: tell a coding agent how to work in a repository. `CLAUDE.md` is read by Claude Code. `AGENTS.md` is an open convention read by Codex, Cursor, GitHub Copilot and many other agents. The contents can be identical.

### Does Claude Code read AGENTS.md?

Claude Code reads `CLAUDE.md`. To have it follow `AGENTS.md`, put `@AGENTS.md` in your `CLAUDE.md`, which imports the file into the session.

### Should I have both CLAUDE.md and AGENTS.md?

If everyone uses Claude Code, `CLAUDE.md` alone is fine. If anyone uses another agent, keep the rules in `AGENTS.md` and make `CLAUDE.md` import it, so there is one copy to maintain.

### How long should CLAUDE.md be?

As short as it can be while still covering the rules agents would otherwise break. It is loaded into every session, so long files cost context and bury the important lines. Move plans, decisions and runbooks into separate documents and link to them.

### Where do I put things that change every week?

In their own documents, not in the instruction file. A plan or decisions document that agents read at the start and update at the end keeps the instruction file stable. See [Claude Code memory across sessions](/blog/claude-code-memory-across-sessions).

## Related reading

[Why Claude keeps forgetting context](/blog/claude-keeps-forgetting-context), and [Docs next to code](/docs/docs-next-to-code) on keeping a vault in a repository.
