Claude Code does not remember your last session. Each new session starts with an empty context and reads a few files on the way in, mainly `CLAUDE.md`. So memory across sessions in Claude Code means one thing in practice: write what should carry over into a file Claude Code reads at the start, and keep that file current.

## What does Claude Code remember between sessions?

Anthropic's [Claude Code memory documentation](https://code.claude.com/docs/en/memory) describes the files it loads at startup. In short:

- **Your `CLAUDE.md` files.** A project `CLAUDE.md` in the repository, and a personal one in `~/.claude/`, are loaded at the start of every session. From v2.1.277 a project `AGENTS.md` is read instead when there is no project `CLAUDE.md`. A `CLAUDE.md` can pull in other files with `@path/to/file`, so a short one can point at longer documents.
- **Notes it keeps for itself.** Recent versions of Claude Code can save notes about a project as they work and read them back next time. They are useful for small facts, and they are private to your machine and your account.
- **The code itself.** Claude Code can read your repository, commit history and anything else on disk. Everything it learns that way it learns again, each session.

![A new Claude Code session loads CLAUDE.md and Claude’s own notes, and reads code and documents when needed. Yesterday’s conversation is not carried over](/blog/claude-code-memory-across-sessions.svg)

What it does not carry: the conversation. The reasoning behind a decision, the approach you tried and abandoned, the plan you agreed on at the end of yesterday's session. When the session ends, all of that is gone unless someone wrote it down.

Long sessions have the same problem from the inside. When the context fills up, Claude Code compacts it into a summary, and details drop out of the summary. That is when it starts asking things you already answered.

## What should you write down, and where?

Not everything belongs in `CLAUDE.md`. It is loaded into every session, so a long one costs context and buries the rules that matter.

| | Where it goes | Example |
|---|---|---|
| Rules that always apply | `CLAUDE.md` | Use npm, not yarn. Never edit generated files. |
| How the project is laid out | `CLAUDE.md`, briefly | Server code lives in `packages/platform`. |
| The current plan | A plan document `CLAUDE.md` points at | This week: migrate auth, then billing. |
| Decisions and their reasons | A decisions document | We dropped Redis on Dec 3 because... |
| How to run, debug and release | A runbook | How to apply a migration to production. |

The last three change every week, and they are what you end up re-explaining. Keep them as separate documents, name them in `CLAUDE.md`, and tell Claude Code to update them when they change: *"When we change the plan or make a decision, update docs/plan.md before you finish."*

## When do files in the repository stop being enough?

Plan and decision files in the repository work well for one person and one agent. They strain in three situations:

- **Other agents need them.** Claude in the browser, ChatGPT, or a teammate's Cursor can't read a file that lives only on your laptop.
- **Several sessions edit them at once.** Two Claude Code sessions in two worktrees updating the same `plan.md` produce a conflict, or one quietly overwrites the other.
- **People need to review them.** A plan an agent rewrote overnight should be easy to read, comment on and roll back, without opening a diff.

That is the gap Markbase fills. A Markbase vault is a synced folder of markdown documents. On your machine it is an ordinary folder, so Claude Code reads and edits it with no setup. The same documents are available to Claude, ChatGPT and other agents over MCP at `markbase.so/mcp`, and to your team in the app.

- **Edits from several sessions merge** instead of colliding.
- **Every line is credited** to the person or agent that wrote it, so you can see what last night's session changed.
- **Changes can wait for review.** An agent's edit can show as a revision you accept or reject.

## Make Claude Code remember a project

1. Keep `CLAUDE.md` short: rules, layout, and links to the documents below.
2. Create a plan, a decisions document and a runbook. Put them in a [Markbase vault](https://markbase.so) if other agents or people need them too.
3. Add one line to `CLAUDE.md`: read the plan before starting, update it before finishing.
4. At the end of a session, ask Claude Code to write down anything the next session would otherwise have to rediscover.
5. Next session, check that it opened the plan first. In Markbase, the document's Analytics panel shows each read.

## Frequently asked questions

### Does Claude Code remember previous sessions?

Not the conversation. Each session starts fresh and reads your `CLAUDE.md` files and any notes Claude Code saved for the project. Anything else, such as decisions, plans and what was tried, carries over only if it was written to a file Claude Code reads.

### How do I give Claude Code persistent memory?

Write what should persist into files and make sure Claude Code reads them at the start: rules in `CLAUDE.md`, and plans, decisions and runbooks in documents that `CLAUDE.md` points to. Ask it to update those documents before a session ends.

### Why does Claude Code forget things in the middle of a session?

Long sessions get compacted: older parts of the conversation are replaced by a summary, and details that were not in the summary are gone. Keeping the plan in a file means the details survive compaction, because Claude Code can read the file again. See [why Claude keeps forgetting](/blog/claude-keeps-forgetting-context).

### Can two Claude Code sessions share memory?

Yes, if they read and write the same documents. Files in one repository work for sessions on one machine. For sessions on different machines, other agents or teammates, keep the shared documents in a Markbase vault, where simultaneous edits merge.

### Should memory go in CLAUDE.md or AGENTS.md?

Rules for every agent can go in `AGENTS.md`, which Codex, Cursor and others read. Recent Claude Code versions read it too when there is no `CLAUDE.md`; if you keep both, import `AGENTS.md` from `CLAUDE.md`. See [CLAUDE.md vs AGENTS.md](/blog/claude-md-vs-agents-md).

## Related reading

[Shared memory for AI agents](/blog/shared-memory-for-ai-agents) covers the same idea across several agents and tools, [Codex memory across sessions](/blog/codex-memory-across-sessions) answers the question for Codex, and [Agents](/docs/agents) in the docs explains how Claude Code reaches a vault.
