Shared memory for AI agents is a place every agent reads before it starts and writes to when it learns something, so the next agent, in any tool, picks up where the last one stopped. The simplest version that works across Claude Code, Codex, Cursor and ChatGPT is not a database or a vector store. It is a folder of markdown documents that all of them can open.

## Why don't AI agents share memory by default?

Every agent session starts empty. Claude Code reads its `CLAUDE.md` ([Anthropic's memory docs](https://code.claude.com/docs/en/memory)), Codex reads [`AGENTS.md`](https://agents.md), Cursor reads its rules, and a chat in ChatGPT reads nothing at all. What one of them figured out an hour ago lives in a transcript the others will never see.

That gets worse as soon as you run more than one:

- **Two agents, two versions of the truth.** One agent decides the API returns cents, another assumes dollars. Neither is wrong about what it was told; they were told different things.
- **The handoff is a copy and paste.** You finish a plan in Claude, paste it into Cursor, and from then on the two copies drift apart.
- **Each tool has its own memory, in its own format.** ChatGPT's memory, Claude's project knowledge and Cursor's rules don't read each other. Switching tools means starting over.

## What does shared memory for agents need?

- **Readable by every agent you use.** Not a plugin for one tool. Markdown is the one format every model reads and writes well, with nothing to translate.
- **Written on purpose.** A transcript holds every position in an argument, including the wrong ones. Shared memory should hold the conclusion: the decision, the reason, and what to do next.
- **Editable by several writers at once.** Two agents and a person will touch the same document in the same hour. Their edits have to merge, not overwrite each other.
- **Attributed.** When an agent changes the plan, you need to see which agent, for whom, and which lines, so a wrong turn can be traced and undone.
- **Somewhere the agent already looks.** Knowledge an agent has to decide to go and search for gets skipped at exactly the moment it matters.

## How do teams share memory between agents today?

| | Shared folder or repo | Memory API (mem0, Letta, Zep) | Markbase vault |
|---|---|---|---|
| What is stored | Files you write | Facts extracted from chats | Markdown documents |
| Which agents can use it | Any agent that edits files | Agents you wire to the API | Any agent: as files on disk or over MCP |
| Several writers at once | Git conflicts, or last save wins | Records, not documents | Edits merge line by line |
| Who changed what | Git blame, after a commit | Logs | Every line credited to its person or agent |
| People can read it | Yes, in an editor | Through a dashboard | Yes, in the app, with comments and history |

A git repository is a good start for one developer. It strains once agents outside the repo, like Claude in a browser or ChatGPT, need the same notes, and once several sessions edit the same file between commits. Memory APIs such as [Mem0](https://github.com/mem0ai/mem0) and [Letta](https://docs.letta.com) are built for an agent recalling facts about a user; they are a poor fit for a team's plans, decisions and runbooks. We compare them in more detail in [Mem0 and Letta alternatives](/blog/mem0-letta-alternative).

## How does shared memory work in Markbase?

A Markbase vault is a synced folder of markdown documents. Agents reach it two ways, and both see the same documents.

![Claude and ChatGPT connect to a Markbase vault over MCP, Claude Code, Codex and Cursor edit it as files on disk, and the team reviews it in the app](/blog/shared-memory-for-ai-agents.svg)

- **As files on your disk.** The Mac app keeps the vault in a folder. Claude Code, Codex and Cursor edit it the way they edit code, with no key to hand out. The sync merges their edits with everyone else's.
- **Over MCP, at one address.** Claude, ChatGPT and any agent that takes a remote MCP server connect to `markbase.so/mcp`. They can search, read, create and edit documents, and comment on them.
- **Edits merge instead of colliding.** Two agents editing the same document at once both land. Changes an agent makes can show as revisions a person accepts or rejects.
- **You can see who read and wrote what.** Each document's Analytics panel shows which agents read it, for whom, and who wrote each line. See [which agents read a doc](/blog/see-what-agents-did).

So the plan Claude wrote in a chat this morning is the same document Claude Code reads in your repo this afternoon, and the same one your teammate's Cursor updates tonight.

## Set it up in five minutes

Start with one document every agent should read, such as the plan for what you are building this week.

1. Sign up at [markbase.so](https://markbase.so) and create a vault.
2. Connect your agents: add `markbase.so/mcp` in Claude or ChatGPT, or install the Mac app so Claude Code, Codex and Cursor see the vault as a folder.
3. Ask one agent to write the plan into the vault.
4. Add one line to `CLAUDE.md` or `AGENTS.md` telling agents to read that document before starting and to update it when something changes.
5. Open the document in Markbase and check Analytics to see which agents read it and what they changed.

## Frequently asked questions

### What is shared memory for AI agents?

A store that several agents read from and write to, so what one agent learns is available to the next one, in the same tool or a different one. For coding agents the most practical form is a set of markdown documents, such as plans, decisions and runbooks, that every agent loads at the start of a task.

### How do I share context between Claude Code sessions?

Put what should carry over in a file Claude Code reads at the start of every session. A project `CLAUDE.md` works for instructions. For plans and decisions that several sessions, people or other agents also edit, keep them in a shared vault and point `CLAUDE.md` at them. See [Claude Code memory across sessions](/blog/claude-code-memory-across-sessions).

### Can Claude, ChatGPT and Cursor share the same memory?

Not through their built-in memory features, which are separate and private to each product. They can share documents: connect each one to the same Markbase vault, over MCP for Claude and ChatGPT and as a folder for Cursor, and they read and edit the same files.

### Is a vector database good shared memory for agents?

It is good for searching a large pile of text. It is weak as shared memory for decisions, because search returns every discussion that mentions a topic rather than the conclusion someone settled on. Agents acting on a plan need the written conclusion.

### Is Markbase free?

Markbase has a free plan at markbase.so, and a [paid one](/pricing) for more documents. The code is open source under Apache-2.0, and a team can self-host it.

## Related reading

[Institutional memory for AI agents is not memory](/blog/institutional-memory-for-ai-agents) on why the written record beats recall, and [what an xAI engineer's agent org teaches us about shared state](/blog/agent-org-shared-state) for a fleet of 200 agents run on one shared store. For what happens as the documents pile up, see [what 1,200 team docs look like underneath](/blog/what-team-docs-look-like-underneath). For one tool at a time, see [Claude Code memory](/blog/claude-code-memory-across-sessions) and [Codex memory](/blog/codex-memory-across-sessions) across sessions. For setup details see [Agents](/docs/agents) in the docs.
