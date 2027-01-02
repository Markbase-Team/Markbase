Codex does not remember your last session unless you turn that on. Its memories are off by default, so a new chat starts with your `AGENTS.md` files and nothing else from yesterday. You can switch memories on, and you should still write plans and decisions into files: OpenAI's own docs say to treat memories as a recall layer, not as the only place for rules that must always apply.

## What does Codex carry over between sessions?

Three things can reach a new session, and they work very differently.

| | What it holds | When Codex uses it |
|---|---|---|
| `AGENTS.md` | Instructions you wrote | Every session, before any work |
| Memories | Notes Codex makes from earlier chats | Only after you enable them |
| `codex resume` | The transcript of one earlier chat | When you reopen that chat |

- **`AGENTS.md` is always read.** Codex starts with the one in `~/.codex`, then reads from your project root down to the folder you are in ([OpenAI's AGENTS.md guide](https://developers.openai.com/codex/guides/agents-md)). It stops adding files at 32 KiB by default, so a long file can push out the ones after it.
- **Memories are opt in.** Once enabled, Codex turns useful parts of earlier chats into files under `~/.codex` and uses them in later sessions ([OpenAI's memories docs](https://learn.chatgpt.com/docs/customization/memories)).
- **Resuming is not remembering.** `codex resume --last` reopens the latest chat from the current folder with its transcript. A new chat started beside it knows nothing about it.

## Turn on Codex memories

In the ChatGPT desktop app, open **Settings > Personalization** and turn on **Enable Codex memories**. For the CLI, add this to `~/.codex/config.toml`:

```toml
[features]
memories = true
```

Then type `/memories` in a chat to choose whether that chat can use memories, and whether later ones can learn from it.

## Why does Codex keep forgetting context?

If Codex forgets even with memories on, it is usually one of these. The numbers are the defaults in [OpenAI's configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference).

- **The last chat is too recent.** Codex waits until a chat has been idle for 6 hours before it learns from it. Close a session at noon, open a new one at one, and nothing has carried over yet.
- **You are close to your usage limit.** Codex skips making memories when less than 25% of your rate limit is left.
- **The chat is too old.** Chats older than 30 days are not used to make new memories.
- **You changed computers.** Memories are local files. Your other laptop, and your teammate's, start without them.
- **The session got long.** Codex compacts a long chat into a summary to free up space. The gist survives, and a detail such as the option you ruled out may not.
- **It was not worth a memory, according to Codex.** You don't choose what gets saved. The reason behind a decision can be left out without anyone noticing.

![Codex waits until a chat has been idle for 6 hours before it may make a memory. A document is ready for the next chat as soon as it is saved](/blog/codex-memory-across-sessions.svg)

The first five can be changed or worked around. The last one is why the things that matter belong in a document.

## What should you write down for Codex?

| What Codex forgets | Where to keep it |
|---|---|
| Rules that always apply | `AGENTS.md`, kept short |
| What we are building and the next step | A plan document |
| Why we chose this approach | A decisions document, dated |
| How to run, test and release | A runbook |

Put the last three in their own files and point to them from `AGENTS.md`. Codex loads that file before it starts work, so two lines are enough:

```md
Read docs/plan.md and docs/decisions.md before you start.
Update them before you finish if the plan or a decision changed.
```

Unlike a memory, a document is ready the moment it is saved. The next session can read it a minute later.

## What if you use more than Codex?

Codex memories stay with Codex. Claude Code, Cursor and a teammate's agent can't use them, and files in your repository don't reach Claude or ChatGPT in the browser.

A [Markbase](https://markbase.so) vault keeps the plan, decisions and runbooks where all of them can read and edit:

- **Codex connects with one command.** `codex mcp add markbase-docs --url https://markbase.so/mcp` adds the server and opens the sign-in in your browser. With the Mac app, the vault is also an ordinary folder on your disk.
- **Other agents open the same documents.** Claude, ChatGPT, Claude Code and Cursor read what Codex wrote, and their edits merge.
- **You can check the record.** Each line shows which person or agent wrote it, and an agent's change can wait for you to accept it.

## Make Codex remember a project

1. Turn on memories for the small things, such as preferences and habits.
2. Ask Codex to write the current plan and the decisions so far into two documents.
3. Keep them in the repository if only Codex needs them, or in a [Markbase vault](https://markbase.so) if other agents or people do.
4. Add the two lines above to `AGENTS.md`, with the names of your documents.
5. Start a new chat and ask, "What are we working on, and what did we decide?" If the answer is wrong, fix the document.

## Frequently asked questions

### Does Codex remember previous sessions?

Not by default. A new Codex session reads your `AGENTS.md` files. If you enable memories, it can also use notes made from earlier chats. To continue one specific chat with its history, use `codex resume`.

### How do I enable memory in Codex?

Turn on **Enable Codex memories** under **Settings > Personalization** in the ChatGPT desktop app, or set `memories = true` under `[features]` in `~/.codex/config.toml`. Use `/memories` to change it for a single chat.

### Where does Codex store its memories?

On your computer, in your Codex home folder, which is `~/.codex` by default. Newer setups use `memories_v2` and older ones use `memories`. OpenAI describes these files as generated state, so read them if you like, but don't rely on editing them.

### Why does Codex lose context in a long session?

Codex replaces earlier turns with a summary when a chat gets long, or when you type `/compact`. Details missing from the summary are gone from the working context. If the plan is in a file, Codex can read it again.

### Is AGENTS.md the same as Codex memory?

No. You write `AGENTS.md`, and Codex reads it in every session. Codex writes memories itself, from earlier chats. Put rules in `AGENTS.md`. See [CLAUDE.md vs AGENTS.md](/blog/claude-md-vs-agents-md) if you also use Claude Code.

### Can Codex and Claude Code share memory?

Not through their own memory features. They can share documents: point `AGENTS.md` and `CLAUDE.md` at the same plan, in one repository or in a shared vault. See [shared memory for AI agents](/blog/shared-memory-for-ai-agents).

## Related reading

[Claude Code memory across sessions](/blog/claude-code-memory-across-sessions) covers the same question for Claude Code, and [Agents](/docs/agents) in the docs has the setup for Codex.
