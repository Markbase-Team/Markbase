<p align="center">
  <img src="docs/assets/logo.png" alt="Markbase" width="112" height="112">
</p>

<h1 align="center">Markbase</h1>

<p align="center"><strong>Automate your institutional knowledge.</strong></p>

<p align="center">
  <img src="apps/web/public/welcome-doc.gif" alt="Markbase: a markdown doc shared with people and AI agents, with Claude and Codex editing it live, a passage marked as conflicting with another doc, and an agent's comment beside the text" width="900">
</p>

<p align="center"><em>On markbase.so, Markbase can go through your docs overnight whenever something has changed. It corrects what's out of date, and you accept or reject each correction.</em></p>

Automate your institutional knowledge. Markbase keeps your team's docs up to
date, written by the people and AI agents doing the work. The documents are
plain .md files in a folder that syncs to the cloud, edited by people in the
browser or the Mac app and by agents such as Claude Code, Codex and Cursor,
with version history, comments and sharing. Everyone reads one version, and
nothing is locked in: the folder is yours, and it keeps working without us.

- **Use it:** [markbase.so](https://markbase.so) — sign-up is open.
- **Desktop app (macOS, Apple silicon):**
  [download the latest](https://github.com/Markbase-Team/Markbase/releases/latest/download/Markbase-arm64.dmg) ·
  [release notes](https://markbase.so/releases)
- **Docs:** [markbase.so/docs](https://markbase.so/docs) — formats, vaults,
  shared documents, working next to your code.
- **Run your own:** [SELF-HOSTING.md](./SELF-HOSTING.md) — one instance for a
  team, on Docker or Vercel, with a Supabase project you own.

Not to be confused with the `markbase` static site generator on npm
([markbase.lukasbach.com](https://markbase.lukasbach.com)), the Markbase
publishing plugin for Obsidian ([markbase.xyz](https://markbase.xyz)) or the
`markbase` Rust crate on crates.io, a CLI that indexes markdown files for
agents. This Markbase is the one at [markbase.so](https://markbase.so); its
CLI is `@markbase/cli`.

## How it works

A **vault** is a set of documents in the cloud and, on each machine that
mounts it, one folder that mirrors them. A background sync keeps the two in
step, both ways, and merges concurrent edits instead of overwriting them —
git without push and pull.

- **People** write in the browser or the desktop app: comments anchored to the
  text, version history, sharing by link or by name.
- **Agents** — Claude Code, Codex, Cursor, anything that edits files — work on
  the markdown in the folder. The sync daemon holds the only credential; the
  agent needs none. For agents that are not on your disk there is an MCP
  server with the document tools — `npx @markbase/cli mcp install` connects
  Claude Desktop, Claude Code, Codex and Cursor, and so does Settings in the
  desktop app — plus an HTTP API and a skill
  ([`skills/markbase`](./skills/markbase)). Both also give Claude Code, Codex
  and Cursor the audit hooks that let a document's history name the agent
  that edited a file.
- **Teams** keep the vault in the repository, beside the code it describes, so
  the spec an engineer's agent builds from is the one the PM edited this
  morning.

The same build serves the hosted app and every self-hosted instance. An
instance that is not markbase.so is invite-only: the first account created on
it is the admin, and teammates join through a link from Settings.

## Connect an agent

Every agent connects to the hosted MCP server at `https://markbase.so/mcp` and
signs in in the browser. No key goes in its config.

| Agent | How |
|---|---|
| Claude | Settings, Connectors, Add custom connector, paste the address |
| ChatGPT | Plugins, Add, Add custom MCP server, paste the address, keep OAuth, then Connect |
| Claude Code | `claude mcp add --transport http markbase-docs https://markbase.so/mcp` |
| Codex | `codex mcp add markbase-docs --url https://markbase.so/mcp` |
| Cursor, VS Code | the one-click buttons in the dashboard, under API keys |

## What is in this repository

```
apps/web/        The web app and the HTTP API (Next.js). What markbase.so and a
                 self-hosted instance both run.
apps/app/        The desktop app (Electron): the same documents, plus the sync
                 that mirrors a vault to a folder.
apps/markbase/   The `markbase` CLI (@markbase/cli): sign in, mount a vault,
                 run the sync as a background service.

packages/shared/     One package (@markbase/shared) that runs everywhere: types,
                     the API client, the document engine (CRDT, markdown),
                     pure logic. No Node.js built-ins, no secrets. Imports
                     nothing else in packages/.

packages/platform/   What everything is built on, split by where code runs.
                     May import shared; never a feature.
  ui/                React components. Runs where there is a screen.
  server/            Runs on the web server only: the database client and
                     queries, API keys, the caller, the model client.
  local/             Runs on the user's machine only (the CLI and the desktop
                     app's main process): vault/ (watcher, lock, registry, file
                     sync), runner/ (the ticket worker), flows/ (sign in, mount
                     a vault, asked through an operator).
  agent/  registry/  Self-contained: the agent rail, and the feature manifests.

packages/features/   Things that live in the kernel. May import platform and shared.
  docs/              Collaborative documents: the editor, comments, history,
                     publishing, and the API behind them. Released.
  agents/ attention/ diary/ email/ projects/ reader/ skills/ terms/ today/
                     In the repository, not in the released product. A build
                     ships them only when MARKBASE_FEATURES names them.

supabase/        Migrations and database tests. The schema is built from these.
docs/            Design notes: the shared vault, the workspace layout, how
                 features plug in, and how to add an API endpoint so agents
                 get it as a tool (docs/adding-an-endpoint.md).
```

Imports run one way: features may import platform and shared, platform may import
shared, and shared imports neither. Inside platform, `ui`, `server` and `local`
never import each other; they meet over HTTP.
`packages/shared/test/package-boundary.test.ts` fails if an edge is
added back.

## Develop

From a fresh clone to a running app, in order. You need **Node.js 22 or
later** and **Docker** (the local database runs in it).

### 1. Install

```bash
npm install            # at the repo root; one install for every workspace
```

### 2. Start the database

Markbase runs on Supabase — auth, realtime, storage and Postgres — so this
comes before the app: without a project to talk to, no page renders. The local
stack is a full Supabase on your machine:

```bash
npx supabase@2 start
```

The first start pulls the images and applies everything in
`supabase/migrations`, so the schema is ready when it finishes. Use `@2`: the
repository targets the Supabase CLI 2 line.

One local-only fix, once after every fresh start or `db reset`: the local
image leaves the API's role without access to the tables the migrations
created, and the app answers `42501` until it is granted.

```bash
docker exec "$(docker ps --format '{{.Names}}' | grep '^supabase_db_')" psql -U postgres -d postgres -c "grant all on all tables in schema public to service_role; grant all on all sequences in schema public to service_role;"
```

### 3. Point the app at it

```bash
npx supabase@2 status
```

prints the stack's addresses and keys. Put four of them, plus a key of your
own, in `apps/web/.env.local`:

```
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321          # API_URL
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...  # PUBLISHABLE_KEY
SUPABASE_SECRET_KEY=sb_secret_...                        # SECRET_KEY
APP_URL=http://localhost:3000
SECRETS_ENCRYPTION_KEY=                                  # openssl rand -base64 32
```

These are the same names as [`.env.example`](./.env.example), which describes
each one and lists the optional ones.

### 4. Run the web app

```bash
npm run dev            # → http://localhost:3000
```

Because `APP_URL` is not markbase.so, this is a team instance, and it has no
accounts yet: the first page is **Set up localhost:3000**, and the account you
create there is its admin. After that, sign-up needs an invite from Settings.
Mail from the local stack (there is none in this flow) lands in Mailpit at
http://127.0.0.1:54324; the database UI is at http://127.0.0.1:54323.

### 5. Check your change

```bash
npm run typecheck      # every workspace — what CI runs
npm test               # every workspace's tests
npx supabase@2 test db # the database's own tests, after a migration change
```

### 6. The CLI and the desktop app (when you need them)

Both talk to the web app from step 4, so start that first.

```bash
cd apps/markbase && npm run build && npm link
markbase login --app-url http://localhost:3000    # browser sign-in, installs the sync service
markbase vault mount "Team notes" ~/Code/my-app/docs
```

```bash
cd apps/app && npm run build && npx electron .    # a dev run of the desktop app
```

`npm run dist` in `apps/app` packages a DMG; from a fresh checkout that has
two extra steps, in *Building the desktop app* in
[SELF-HOSTING.md](./SELF-HOSTING.md). `markbase instance <url>` shows or
changes which instance the CLI and the desktop app talk to, and
`MARKBASE_APP_URL` overrides it for one command.

### Against a hosted Supabase project instead

Skip step 2. Create a project on supabase.com, apply the migrations with
`npx supabase@2 db push --db-url "<its connection string>"`, and take the
values for step 3 from the project's settings —
[SELF-HOSTING.md](./SELF-HOSTING.md) section 1 has the details.

## Contributing

Pull requests are welcome. Commits need a `Signed-off-by` line (`git commit
-s`); [CONTRIBUTING.md](./CONTRIBUTING.md) says why and covers bringing code
from elsewhere.

## Licence

[Apache-2.0](./LICENSE). The licence covers the code, not the name or the
logo: [TRADEMARK.md](./TRADEMARK.md) says what you may do with those without
asking. Third-party notices are in
[THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
