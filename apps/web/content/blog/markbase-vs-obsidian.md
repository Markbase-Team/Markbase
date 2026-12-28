Obsidian and Markbase agree on the thing that matters most: your notes are markdown files in a folder you own. Obsidian is the better personal tool, by a distance. Markbase is what you reach for when the folder stops being one person's and becomes a team's, with teammates and agents editing the same files at the same time. I make Markbase, so take this as one side of the comparison, with the facts dated at the bottom.

## The short answer

Obsidian is a personal knowledge base: a free app over a local folder of markdown, with backlinks, a graph, Canvas, Bases and thousands of plugins. Markbase is a team knowledge base over the same kind of folder: a vault that syncs to every machine and the cloud, merges edits from people and agents as they happen, anchors comments to the text, gives each document roles, and credits every line to the person or agent that wrote it. Choose Obsidian for notes that are yours alone. Choose Markbase, or add it beside Obsidian, once teammates and agents edit the same files.

## At a glance

| | Obsidian | Markbase |
|---|---|---|
| What a document is | A `.md` file in a local vault | A `.md` file in a synced vault |
| Where it lives | Your disk; Obsidian Sync copies it between your devices | A cloud vault and a folder on each machine, kept in sync both ways |
| Two people editing at once | Sync merges files; live editing needs a community plugin | Edits merge as they happen, one version for everyone |
| Comments | None built in | Anchored to the exact text, for people and agents |
| Permissions | None; whoever has the files | Per document: owner, editor, commenter, viewer |
| Agents on your disk | Edit the files directly | Edit the files directly, merged and credited |
| Agents off your disk | No official MCP server; community plugins | Hosted MCP server at `markbase.so/mcp`, in Claude's connectors directory |
| Who changed what | Sync version history; no per-line credit | Every line credited to its last editor; reads logged per agent |
| Thinking tools | Backlinks, graph view, Canvas, Bases, daily notes | Document properties and saved views |
| Plugins | More than two thousand community plugins | HTTP API, webhooks and MCP, for agents rather than the editor |
| Publishing | Obsidian Publish, $8 a site a month | Any document as a public page, included |
| Platforms | Windows, Mac, Linux, iOS, Android | Web, Mac on Apple silicon |
| Open source | No; the app is closed source | Apache-2.0; self-host on your own Supabase |
| Price | App free; Sync $4 or $8 a user a month billed yearly; commercial license optional | Free plan; [paid plan](/pricing) for more documents |

Prices and features are as published by Obsidian in December 2026. Sources are at the bottom.

## What you both get

- **Plain files.** An Obsidian vault and a Markbase vault are both folders of `.md` files. Open either in VS Code, grep it, commit it. Nothing is locked in.
- **Agents that edit files work on both.** Claude Code, Codex and Cursor edit markdown on disk, so pointing one at an Obsidian vault or a Markbase folder just works. This is the quiet reason both tools fit the agent era better than a hosted wiki does.
- **Free to start.** The Obsidian app is free, and since February 2025 its commercial license is optional. Markbase has a free plan at markbase.so.

## Where Obsidian is better

- **Thinking alone.** Backlinks, the graph view, Canvas, daily notes, Bases for database-like views of your notes, a Web Clipper, and a theme and hotkey for everything. Markbase has none of the graph and canvas features and does not try to.
- **Plugins.** More than two thousand community plugins. Whatever you want your notes to do, someone has written it. Markbase has an HTTP API, webhooks and an MCP server, which is a different kind of extensibility: for agents, not for the editor.
- **Every platform.** Windows, Mac, Linux, iOS and Android. Markbase runs in the browser and as a Mac app on Apple silicon.
- **Working offline.** Obsidian is local first and needs no account. A Markbase folder also works offline, because it is files, but the product assumes you sync.

## Where the folder becomes a team's

Obsidian Sync copies files between your own devices. Teams use it, and it works until two people edit the same note at once. Live collaboration, comments and permissions come from community plugins such as Relay or Team Relay, each with its own server, pricing and maturity.

Markbase is built for that case from the start.

- **Edits merge as they happen.** Two people, or a person and an agent, edit the same document and both see one version. There is no pull and push. In the rare case that the same lines changed on two offline machines and cannot merge, the document keeps the cloud's text and your version is saved to a `.conflicts` folder, so nothing is lost.
- **Comments live on the text.** A question or a blocker is anchored to the exact passage and resolves when it is settled, in the browser, the Mac app or from an agent.
- **Roles per document.** Owner, editor, commenter or viewer, for people and for agents. A commenter can raise questions but never change the text. Share by name, by link with people who have no account, or publish as a public page.

## Agents: on disk and off it

Both tools let a local agent edit files. The difference is what happens around that.

- **Credit per line.** In Markbase every line is credited to the person or agent that last changed it, and each document's Analytics panel shows which agents read it and for whom. An Obsidian vault has no record of who changed what beyond your git log, if you keep one.
- **Agents that are not on your disk.** Claude on the web or your phone, ChatGPT, a teammate's Codex: they connect to Markbase's hosted MCP server at `markbase.so/mcp`, sign in once, and read, edit and comment through the same roles. Obsidian has no official MCP server; community plugins and third-party servers fill the gap on one machine at a time.
- **Passage edits with history.** A Markbase agent quotes the passage it wants to change and replaces exactly that. Each save is a version to compare and roll back.

## Price

- **Obsidian.** The app is free. Sync is $4 a user a month on the Standard plan and $8 on Plus, billed yearly. Publish is $8 a site a month. The commercial license, $50 a user a year, is voluntary.
- **Markbase.** A free plan at markbase.so, with sync, comments, history and sharing included, and a [paid one](/pricing) for more documents. Open source under Apache-2.0; self-host it as one Docker image on your own Supabase project.

## Pick Obsidian if

- **The vault is yours alone.** Nothing on this page beats Obsidian as a personal knowledge base.
- **You live in the graph.** Backlinks, Canvas and Bases are the way you think.
- **You need Windows, Linux or mobile.** Markbase does not run there today.

## Pick Markbase if

- **Teammates edit the same files.** Merge on the fly, comments on the line, roles per document.
- **Agents are among the editors.** Credit per line, read analytics, a hosted MCP server for agents off your disk.
- **The folder lives next to the code.** Keep the vault in the repository's `docs/`, so the spec an engineer's agent builds from is the one the PM edited this morning.

## Frequently asked questions

### Can I use Obsidian and Markbase on the same folder?

Yes. Mount a Markbase vault as a folder inside your Obsidian vault. Obsidian keeps reading and writing the files as before, and Markbase syncs them to your team, keeps their history and adds comments and roles. Many people keep Obsidian for their own notes and Markbase for the team's.

### Is Markbase an Obsidian alternative for teams?

Yes, for the team case. Obsidian Sync copies files between one person's devices and leaves live collaboration, comments and permissions to community plugins. Markbase merges edits from several people and agents as they happen, anchors comments to the text and sets a role per document, with nothing to install beyond the app.

### Does Markbase replace Obsidian Sync?

For a team, yes: Markbase syncs the folder, merges concurrent edits and keeps a version per save. For one person syncing their own devices, Obsidian Sync is the simpler choice, and the two can run side by side on different folders.

### Does Markbase have a graph view or plugins?

No. Markbase has no graph view, Canvas or plugin system. It has document properties with saved views, an HTTP API, webhooks and an MCP server, which extend it for agents rather than for the editor.

### Does Markbase run on Windows, Linux or mobile?

The web app runs in any browser. The desktop app, which mounts a vault as a folder, is for macOS on Apple silicon today. Obsidian runs on Windows, Mac, Linux, iOS and Android.

## Related comparisons

Markbase against the other tools people weigh it with: [Markbase vs Notion](/blog/markbase-vs-notion), for teams choosing between a folder of files and a workspace of blocks, and [Markbase vs OpenKnowledge](/blog/markbase-vs-openknowledge), for Inkeep's local, git-backed editor. For the vault model itself, see [Vaults](/docs/vaults) and [Agents](/docs/agents) in the docs. And for agent memory tools, see [Mem0 and Letta alternatives](/blog/mem0-letta-alternative).

## Where this comes from

Obsidian's prices and the optional commercial license are as published on obsidian.md in December 2026. The collaboration plugins named are listed in Obsidian's community plugin directory; their features are as their authors describe them. Markbase's details are our own. If a line about Obsidian is wrong, write to us and it gets fixed, with the correction dated here. Markbase is not affiliated with Obsidian.

## Keep Obsidian, share one folder

Many people use both: Obsidian for their own notes, Markbase for the team's. Try it with one folder.

1. Sign up at [markbase.so](https://markbase.so) and install the Mac app.
2. Create a vault and mount it as a folder, inside your Obsidian vault if you like. Obsidian keeps working on the files.
3. Share a document with a teammate, or connect Claude from the connectors directory, and watch the edits arrive.
4. Open a document in Markbase and choose **Analytics** to see who wrote which line.
