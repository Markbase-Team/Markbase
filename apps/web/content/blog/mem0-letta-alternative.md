Mem0 and Letta give an agent memory: Mem0 extracts facts from conversations and retrieves them later, and Letta builds agents that manage their own memory as they run. If what you need is an agent that remembers a user, they are good choices. If what you need is a team's plans, decisions and runbooks that every agent reads and keeps current, you want documents, not memories, and that is the gap Markbase fills.

## At a glance

| | Mem0 | Letta | Markbase |
|---|---|---|---|
| What it is | A memory layer you add to your agent | A platform for building stateful agents | A shared vault of markdown documents |
| What it stores | Facts extracted from conversations | Memory blocks and archives the agent edits | Documents people and agents write |
| How agents use it | Your code calls its API to add and search | Agents built on Letta use it natively | Any agent: files on disk, or MCP at `markbase.so/mcp` |
| Works with Claude Code, Cursor, ChatGPT out of the box | Through integrations you set up | Agents run inside Letta | Yes |
| People can read and edit it | Through a dashboard | Through Letta's tools | Yes, in the app, with comments and history |
| Who changed what | Memory history | Agent state history | Every line credited to its person or agent |
| Open source | Yes | Yes | Yes, Apache-2.0 |

## What are Mem0 and Letta built for?

- **[Mem0](https://github.com/mem0ai/mem0) is a memory layer for apps you build.** Your agent sends it conversations, Mem0 uses a model to pull out facts worth keeping, such as a user's preferences, and your agent searches them before answering. It suits a support bot that should remember a customer, or an assistant that should remember a person across chats.
- **[Letta](https://docs.letta.com) is a way to build agents with memory.** It grew out of the [MemGPT research project](https://arxiv.org/abs/2310.08560). Agents built on it keep core memory in context and move older material to archival storage, editing both with tools as they run. It suits long-running agents you design and host yourself.

Both are about one agent, or one application, remembering. Both expect you to write code against them.

## When is agent memory the wrong tool?

The questions teams using coding agents run into are different:

- **"Every agent should follow the same plan."** Claude Code, Codex, Cursor and a chat in Claude each need to read the current plan. You didn't build those agents, so you can't wire a memory API into them.
- **"I need the conclusion, not the discussion."** Extracted memories and retrieved snippets come from conversations, and conversations contain every option considered. An agent about to act needs the one that was chosen, written down.
- **"A person has to be able to check it."** When an agent rewrites the deploy runbook, someone should read the change, comment on it and roll it back if it's wrong. That needs a document, not a record in a store.

We wrote more about that difference in [Institutional memory for AI agents is not memory](/blog/institutional-memory-for-ai-agents).

![Agent memory picks facts out of chats for an agent to recall. With shared documents, agents and people read and edit one record of what was decided](/blog/mem0-letta-alternative.svg)

## What Markbase does instead

- **It is a folder of markdown documents.** The format every model reads and writes, with nothing to integrate.
- **Every agent reaches it.** Claude Code, Codex and Cursor edit the vault as files on your disk. Claude, ChatGPT and other MCP clients connect at `markbase.so/mcp`.
- **Edits merge.** Several agents and people can edit the same document at once without overwriting each other.
- **It shows who did what.** Each document records which agents read it and who wrote each line, and an agent's change can wait as a revision for a person to accept.
- **It is for teams.** Shared vaults, roles, comments, share links and published pages.

## Which one should you choose?

| If you need | Choose |
|---|---|
| An app or bot that remembers each of its users | Mem0 |
| A custom agent that manages its own long-term memory | Letta |
| Plans, decisions and runbooks every agent and teammate reads and edits | Markbase |
| Both | Use them together: memory for what an agent learns about a user, Markbase for what the team decided |

## Try it in five minutes

1. Sign up at [markbase.so](https://markbase.so) and create a vault.
2. Connect the agents you already use: `markbase.so/mcp` in Claude or ChatGPT, or the Mac app for Claude Code, Codex and Cursor.
3. Ask one agent to write up your current plan as a document in the vault.
4. Ask a different agent to read it and continue the work.
5. Open the document in Markbase and see which lines each agent wrote.

## Frequently asked questions

### What is a good Mem0 alternative?

It depends on what you use Mem0 for. For remembering facts about users inside an app you build, alternatives include Letta and Zep. For giving several existing agents, such as Claude Code, Cursor and ChatGPT, the same plans and decisions to work from, a shared document vault like Markbase fits better than a memory API.

### What is a good Letta alternative?

If you want stateful agents you build and host, Mem0 or Zep combined with your own agent code are options. If you mainly want the agents you already use to share what the team knows, Markbase connects them to the same documents without building an agent.

### Is Markbase a memory layer like Mem0?

No. Mem0 extracts and retrieves memories automatically from conversations. Markbase stores documents that people and agents write and maintain on purpose. Agents read them as files or over MCP.

### Can I use Markbase with Mem0 or Letta?

Yes. They solve different problems. A Letta or Mem0 agent can also connect to Markbase over MCP to read and update the team's documents.

### Is Markbase free?

Markbase has a free plan at markbase.so, and a [paid one](/pricing) for more documents. The code is open source under Apache-2.0, and a team can self-host it.

## Where this comes from

Descriptions of Mem0 and Letta are from their own documentation and repositories as of December 2026: the [Mem0 repository](https://github.com/mem0ai/mem0), the [Letta documentation](https://docs.letta.com), the [Letta repository](https://github.com/letta-ai/letta) and the [MemGPT paper](https://arxiv.org/abs/2310.08560). Markbase's details are our own. If a line about either product is wrong, write to us and it gets fixed. Markbase is not affiliated with Mem0 or Letta.

## Related reading

[Shared memory for AI agents](/blog/shared-memory-for-ai-agents), and our other comparisons: [Markbase vs Notion](/blog/markbase-vs-notion), [Markbase vs Obsidian](/blog/markbase-vs-obsidian) and [Markbase vs OpenKnowledge](/blog/markbase-vs-openknowledge).
