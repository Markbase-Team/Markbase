Claude keeps forgetting context for two reasons. A new chat or session starts with nothing from the last one, and a long one gets summarized when it fills up, losing detail. Neither is a bug you can switch off. The fix is to stop keeping important context in the conversation at all, and keep it in a document Claude reads every time.

## Why does Claude forget context?

- **Between conversations.** A new chat in Claude, or a new Claude Code session, does not see the previous one. Claude's memory features and project knowledge carry some things over, but not the details of what you worked out yesterday.
- **Inside a long conversation.** Every model has a limit on how much text it can hold at once. Near that limit, Claude Code compacts the session into a summary and the Claude apps work from a shortened history. The summary keeps the gist and drops the specifics: the exact field name, the edge case you ruled out, the reason you chose one approach over another.

![A decision kept in Monday’s chat is lost to Tuesday’s chat. Written to decisions.md, it is there for Tuesday’s chat to read](/blog/claude-keeps-forgetting-context.svg)

There is a third, quieter version: **context rot**. Long before the limit, models use long inputs less reliably. Chroma's [Context Rot study](https://research.trychroma.com/context-rot) tested 18 models, including Claude 4, GPT-4.1 and Gemini 2.5, and found their performance grows less reliable as input length grows, even on simple tasks. Earlier, the ["Lost in the Middle" paper](https://arxiv.org/abs/2307.03172) showed models recall information at the start and end of a long context better than in the middle. An instruction you gave two hours ago is technically still there and gets followed less reliably anyway.

## Why doesn't re-explaining fix it?

The usual workaround is to paste the background in again. It works for one session and makes the problem worse over time:

- **Every retelling is slightly different.** You leave out a constraint on Tuesday that you mentioned on Monday, and the agent's work changes with it.
- **It doesn't reach your other tools.** Explaining it to Claude doesn't tell Cursor, Codex or ChatGPT.
- **It doesn't reach your team.** A teammate's agent starts from zero and makes the decision you already made, differently.

## Where should context live instead of the chat?

The context Claude keeps losing has a short list of types, and each one belongs in a document:

| What Claude forgets | Where it should live |
|---|---|
| What we're building and the next step | A plan document |
| Why we chose this approach | A decisions document, dated |
| How the codebase or system fits together | An overview, linked from `CLAUDE.md` |
| What to do and not do | `CLAUDE.md` or `AGENTS.md` |
| How to run, test and release | A runbook |

Then make reading them automatic. In Claude Code, `CLAUDE.md` is loaded at the start of every session ([Anthropic's docs](https://code.claude.com/docs/en/memory)), so one line there does it: *"Read docs/plan.md and docs/decisions.md before starting. Update them before you finish."* In Claude's apps, put the same instruction in a project's instructions. More on what Claude Code carries over in [Claude Code memory across sessions](/blog/claude-code-memory-across-sessions).

## Keep the documents where every agent can reach them

Documents on your laptop solve this for one tool. Most people now use several: Claude in the browser for planning, Claude Code or Cursor for the work, ChatGPT for a second opinion. Each one forgets on its own schedule.

Markbase keeps those documents in one vault every agent can open:

- **Claude and ChatGPT** connect over MCP at `markbase.so/mcp` and can search, read and edit the documents from the chat.
- **Claude Code, Codex and Cursor** see the vault as a folder on your disk and edit it like code.
- **Your team** reads the same documents in the app, comments on them and sees which agent changed which line.

When Claude forgets, the plan is still there, and the next session reads it instead of asking you.

## Stop re-explaining in four steps

1. Next time you catch yourself re-explaining, ask Claude to write that explanation into a document instead.
2. Save it somewhere every agent you use can reach, such as a [Markbase vault](https://markbase.so).
3. Add a line to `CLAUDE.md` or your Claude project's instructions to read it at the start of each session.
4. When something changes, ask the agent to update the document, not just to remember.

## Frequently asked questions

### Why does Claude keep forgetting what I told it?

A new conversation starts without the previous one, and a long conversation gets summarized near Claude's context limit, which drops details. Models also attend less reliably to instructions far back in a long context. Keeping the important parts in a document Claude reads each session avoids all three.

### Does Claude keep context between chats?

No. Each new chat, and each new Claude Code session, starts without the last one. Claude's memory features carry over a few personal preferences, not the specifics of what you worked out before. Keep those specifics in a document Claude reads at the start of each session, and every new chat picks them up.

### Why does Claude Code lose context in long sessions?

When a session approaches the context limit, Claude Code compacts it: older messages are replaced by a summary. Anything not in the summary is gone from the session. If the plan and decisions are in files, Claude Code can read them again after compaction.

### How do I make Claude remember things permanently?

Write them down where Claude reads them automatically: `CLAUDE.md` in Claude Code, project instructions or project knowledge in the Claude apps, or a shared document connected over MCP. Claude's own memory features help for personal preferences, but project decisions belong in documents you can see and edit.

### What is context rot?

The drop in how reliably a model uses information as its context grows longer. Instructions and facts given early in a long conversation are followed less well than recent ones, even before the context limit is reached. Shorter sessions that start by reading a current document avoid it.

### Does this work with ChatGPT and Cursor too?

Yes. They forget for the same reasons. Connecting them to the same Markbase vault means they read the same plan and decisions as Claude does. See [shared memory for AI agents](/blog/shared-memory-for-ai-agents), and [Codex memory across sessions](/blog/codex-memory-across-sessions) for what Codex keeps.

## Related reading

[Institutional memory for AI agents is not memory](/blog/institutional-memory-for-ai-agents) on why written conclusions beat recalled conversations, and [CLAUDE.md vs AGENTS.md](/blog/claude-md-vs-agents-md) on which instruction file to write.
