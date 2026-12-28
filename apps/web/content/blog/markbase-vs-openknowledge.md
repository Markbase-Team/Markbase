OpenKnowledge, from Inkeep, and Markbase were built for the same moment: a team's markdown edited by people and agents at once, with every change merged and credited. They answer one question differently. OpenKnowledge runs on your machine and treats git as the record. Markbase runs a synced vault and treats the vault as the record, with git beside it if you want. I make Markbase, so this is one side of the comparison, with the facts dated at the bottom.

## The short answer

OpenKnowledge is a free, open-source markdown editor from Inkeep that runs locally, merges live edits with a CRDT, and lets Claude Code, Codex and Cursor edit through MCP, with git as the history. Markbase is an open-source document service over the same kind of markdown folder: a vault that syncs between every machine and the cloud, so people in the browser, agents on a server and agents with no checkout all edit one version, with comments, a version per save, roles, sharing, publishing and per-line credit on top. Choose OpenKnowledge when every editor has a clone and git should be the truth. Choose Markbase when some editors do not, or when you want comments, history and sharing on the document rather than in the pull request.

## At a glance

| | OpenKnowledge | Markbase |
|---|---|---|
| What a document is | A `.md` file in a git repository | A `.md` file in a synced vault, in a repository if you like |
| Where it runs | On your machine: `ok start` serves the editor, API, MCP and collaboration | A hosted service at markbase.so, or self-hosted as one Docker image |
| Across machines | Through git: commit, push, pull; a central CRDT server is planned | A background sync keeps every folder and the cloud in step |
| Live editing | Yes, between writers on the same content directory | Yes, between everyone on the vault |
| Agents on your disk | Through the MCP tools; a native file write bypasses the CRDT | Edit the files directly; the sync daemon merges them |
| Agents off your disk | No hosted endpoint | Hosted MCP server at `markbase.so/mcp`, in Claude's connectors directory |
| Who changed what | Edits attributed in the editor; git history | Every line credited to its last editor; reads logged per agent |
| Comments | None; discussion in the pull request | Anchored to the exact text, for people and agents |
| Version history | Git commits | A version per save, with diff and restore |
| Sharing and publishing | The repository's | Roles per document, share links, public pages |
| Webhooks and views | None today | Webhooks on change; saved views over document properties |
| Platforms | CLI and browser; OK Desktop for Mac | Web, Mac on Apple silicon |
| License | GPL-3.0 | Apache-2.0 |
| Price | Free; no hosted service | Free plan; [paid plan](/pricing) for more documents; self-hosting free |

Features are as described in Inkeep's repository and docs in December 2026. Sources are at the bottom.

## What you both get

- **Markdown, edited live.** Both keep a rich editor and the raw markdown in step with a CRDT, so two writers can edit the same document without a conflict.
- **Agents as first-class editors.** Both connect Claude Code, Codex and Cursor over MCP, and both ship an agent skill that teaches the agent how to work in a project.
- **Every change attributed.** Both record who, person or agent, made each edit.
- **Open source.** OpenKnowledge is GPL-3.0. Markbase is Apache-2.0. Both can be read, forked and run by anyone.

## Where it runs

- **OpenKnowledge is local.** `ok init` turns a repository into a project. `ok start` runs one server on your machine: the editor, the API, the MCP endpoint and the collaboration server. Collaboration is live once two writers have the project open against the same content directory. Across machines, the project travels through git: commit, push, pull. Inkeep has said a centralized CRDT server is planned.
- **Markbase is a synced vault.** The vault in the cloud and a folder on each machine hold the same files, and a background sync keeps them in step both ways. A teammate in another city, an agent on a server, and you in the browser see one version, without a push or pull. Run it at markbase.so, or self-host the same build as one Docker image on a Supabase project you own.

The local model is the right choice when the knowledge base is one repository and everyone who edits it has a clone. The synced model is the right choice when some of the editors do not: a PM in the browser, Claude on someone's phone, an agent with no checkout.

## How agents edit

- **OpenKnowledge asks agents to edit through its MCP tools.** A native file write bypasses the CRDT, so the project skill tells agents to stop and use the tools instead. In exchange the edits land live in the editor.
- **Markbase lets agents edit the files.** The sync daemon watches the folder and merges file edits into the document like any other, so Claude Code, Codex and Cursor work the way they already do, with no credential: the daemon holds the only one. Agents off your disk use the hosted MCP server at `markbase.so/mcp`, listed in Claude's connectors directory and working in ChatGPT, with roles that cap what each may do.
- **Passage edits.** Over MCP, a Markbase agent quotes the passage it wants to change and replaces exactly that; the rest stays as written.

## What sits on top of the files

This is where the two part ways most. OpenKnowledge is an editor with collaboration; the record of a project is its git history. Markbase is a document service with an editor.

- **Comments.** Markbase anchors comments to the exact text, for people and agents, and they resolve when settled. OpenKnowledge has no comments of its own; discussion happens in the pull request.
- **Version history.** Markbase keeps a version per save, per document, with a diff between any two and a restore. OpenKnowledge's history is git's, which is excellent if you commit well and silent between commits.
- **Who read it.** Markbase's Analytics panel shows which agents read a document and for whom, and credits every line to its last editor. OpenKnowledge attributes edits in the editor; it does not record reads.
- **Sharing and publishing.** Markbase shares a document by role (owner, editor, commenter, viewer) or by link with people who have no account, and publishes any document as a public page. OpenKnowledge's sharing is the repository's.
- **Webhooks and views.** Markbase fires a webhook when a document changes and lets you save views over document properties, so an agent fleet can keep a task table in a folder. OpenKnowledge has no equivalent today.

## Price

- **OpenKnowledge** is free. There is no hosted service to pay for, because there is no hosted service. You run it, or you run OK Desktop, the Mac app.
- **Markbase** has a free plan at markbase.so, and a [paid one](/pricing) for more documents. Self-hosting is free too, on your own Supabase project.

## Pick OpenKnowledge if

- **Git is the truth for you.** Every change should be a commit, reviewed in a pull request, and the editor is a nicer way to make them.
- **Nothing may leave the machine.** OpenKnowledge is private and local by design. Markbase has a self-hosted option, but it is still a server.
- **You want the editor most.** It is a very good WYSIWYG markdown editor with live cursors, and that may be all you need.

## Pick Markbase if

- **Not every editor has a clone.** People in the browser, agents on the web, teammates with no checkout, all on one version.
- **You want comments, history and sharing on the document.** Without routing a question through a pull request.
- **Agents should keep editing files.** No change to how Claude Code, Codex or Cursor already work.
- **You want to see reads, not only writes.** Which agents opened the runbook before they acted on it.

## Frequently asked questions

### What is OpenKnowledge?

OpenKnowledge is a free, open-source markdown editor from Inkeep, released in June 2026 under GPL-3.0. It turns a folder of `.md` files into a live, multi-writer knowledge base on your machine, with a CRDT merging edits, MCP servers for Claude Code, Codex and Cursor, and git as the version history.

### How is Markbase different from OpenKnowledge?

Both merge live edits from people and agents on the same markdown. OpenKnowledge runs locally and relies on git to move a project between machines; Markbase syncs a vault between every machine and the cloud, and adds comments, a version per save, roles, share links, public pages, webhooks and per-line credit on top of the files.

### Can agents edit Markbase files directly?

Yes. Claude Code, Codex and Cursor edit the markdown in a Markbase folder the way they edit code, and the sync daemon merges and credits each edit. OpenKnowledge asks agents to go through its MCP tools instead, because a native file write bypasses its CRDT.

### Can I use OpenKnowledge and Markbase on the same repository?

Yes. Mount a Markbase vault onto the repository's docs folder. The files stay in git for OpenKnowledge and for your commits, and Markbase syncs them for teammates and agents that have no clone.

### Which one is more open?

Both are open source. OpenKnowledge is GPL-3.0 and has no hosted service, so everything stays on your machine. Markbase is Apache-2.0 and runs the same build as a hosted service at markbase.so and as a self-hosted Docker image on your own Supabase project.

## Related comparisons

Markbase against the tools people weigh it with: [Markbase vs Notion](/blog/markbase-vs-notion), for a folder of files against a workspace of blocks, and [Markbase vs Obsidian](/blog/markbase-vs-obsidian), for the personal vault that becomes a team's. For keeping a vault in a repository, see [Docs next to code](/docs/docs-next-to-code), and for how agents work in it, [Agents](/docs/agents). And for agent memory tools, see [Mem0 and Letta alternatives](/blog/mem0-letta-alternative).

## Where this comes from

OpenKnowledge's design is as described in Inkeep's repository, its docs and its Show HN post from June 2026, read in December 2026; the planned CRDT server is from that post and may have shipped since. Markbase's details are our own. If a line about OpenKnowledge is wrong, write to us and it gets fixed, with the correction dated here. Markbase is not affiliated with Inkeep.

## Try both on one folder

The two can share a repository: OpenKnowledge for the clone, Markbase for everyone without one.

1. Sign up at [markbase.so](https://markbase.so) and install the Mac app.
2. Mount a vault onto your repository's `docs/` folder. The files stay in git; Markbase syncs them.
3. Share one document with a teammate who has no checkout, or connect Claude from the connectors directory.
4. Open the document's **Analytics** panel and see which lines came from which agent.
