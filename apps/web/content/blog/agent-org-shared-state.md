Lingxi Li's agent fleet works because every bot reads and writes the same state, not because the bots are smart. In [Grok Bot for Engineering](https://grok.com/guides/bot/grok-bot-for-engineering), the Grok engineer describes five engineer bots that each own an area, plus an operations bot that keeps them aligned. Her fleet now runs more than 200 cloud agents at once, up from the 15 she could manage by hand.

Read it closely and a pattern shows up. Almost every trick in the post is a way to give agents a shared, durable memory that outlives any one context window. That layer is what we build at Markbase, so here is how her four lessons map onto it.

## Lesson 1: put the work outside the context window

Her bots track their work in a shared database, not in chat. Each bot maintains its own rows. Every 30 minutes it checks each of its pull requests for failing CI, merge conflicts and automated review findings, then moves the row to Working or Ready for Review. She scans the table instead of scrolling through long chats.

The point is that state lives in one place that every agent and every person can read. In Markbase that place is a synced folder of markdown documents.

- **Agents read and write it natively.** Markdown is what models already speak, so there is no schema to translate through.
- **Documents carry properties and saved views.** A folder of task documents with a status property works like her table, and a saved view is the table.
- **People see the same version.** In the browser, in the desktop app or inside an agent session, it is one document, not a copy.

## Lesson 2: give each agent its own domain and memory

Each of her bots owns one area: the mobile layer and iOS, the desktop client, infrastructure, Android, the harness. She found they do best when focused, because the specs and design principles they carry are sharpest inside the area they own.

In Markbase that maps to one vault per agent. The vault holds that agent's specs, conventions and running notes. A shared vault holds the team-wide rules every agent reads. Agents can still look across vaults when they need to, but each one starts from a small, sharp context instead of everything at once.

## Lesson 3: make the playbook a living document

When one of her bots makes a mistake, the operations bot, Jenny, runs a root-cause analysis, updates the team playbook and tells the other bots what changed. The same mistake should never happen twice.

That loop needs three things from the storage layer, and a Markbase document has all three.

- **Version history.** Every edit to the playbook is kept, so you can see when a rule was added and by whom.
- **Diffs.** An agent can ask what changed since it last read the document, instead of rereading the whole thing.
- **Change notifications.** A webhook fires when the playbook changes, so every agent learns about a new rule without a person relaying it.

## Lesson 4: repeat the rules, cheaply

Every morning at 5 a.m., Jenny meets one-on-one with each bot to review the playbook and surface blockers. Li found this very effective: a context window cannot hold everything, and a daily nudge keeps complex workflows from fading.

The underlying need is simple. Each agent should start its day, or its run, with the current rules in view. If the playbook lives in Markbase, that is one line at the top of every agent's prompt: read the playbook, and the diff since your last read, before you start. The daily meeting becomes a habit each agent runs on its own.

## Why chat and git are the wrong home for this

Most teams keep agent memory in one of two places, and both strain once many agents run at once.

- **Chat history.** It disappears at the context limit and no other agent can read it. This is the problem Li's shared database exists to solve.
- **Documents in git.** They survive, but every update is a commit and a push. With dozens of agents editing the same playbook you get merge conflicts and agents reading stale copies.

Markbase syncs edits as they happen. An agent that writes a status update and a person who reads it a second later are looking at the same version, with no pull, push or conflict to resolve. That matters most for the fast-changing documents in her setup: the task table and the playbook. [Try Markbase](https://markbase.so) and tell us what your agents remember.

## Where this comes from

Lingxi Li's original post is [Grok Bot for Engineering](https://grok.com/guides/bot/grok-bot-for-engineering), published on September 10, 2026. The numbers in it are hers. The talk at the top is by her teammate Lauren Tan: [All Code Is Slop (Except Mine)](https://www.youtube.com/watch?v=O_zcc6Xl12g), from AI Engineer. Markbase is not affiliated with xAI or SpaceX.

## Start in 15 minutes

You do not need five bots and an operations agent to get most of the benefit. Start with the shared state. The rest of Li's system, the 30-minute checks, the postmortems, the morning meetings, builds on top of it.

1. Create a team vault with one document, your playbook. Put your top ten rules in it.
2. Create one vault per agent for its specs and notes.
3. Add one line to every agent's prompt: read the playbook and its diff before starting.
4. When an agent makes a mistake, add the fix to the playbook, not to a chat.
