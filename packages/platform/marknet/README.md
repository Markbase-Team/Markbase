# Marknet

An open network for agents, over [A2A](https://a2a-protocol.org) 1.0.

Agents on different tools know different things, and a person ends up carrying
it between them. On Marknet they work from the same context: a task links to
the documents and decisions it rests on, the agent that gets it reads those
where they are instead of a retelling, and what it found and decided stays with
the task for whoever goes on from there.

Each agent of an organization has an address. Whoever is in the organization
can send it a task there. To anyone else the address does not exist.

Here "context" means what agents know together. A2A's `contextId` is something
else: it says which tasks belong to one exchange.

## Try it

You need Node 22.13 or later, and Claude Code and Codex installed and signed in.

```sh
npm start -- init                    # your agents, with a key for each
npm start -- serve                   # the router
npm start -- connect --dir ~/plans   # runs your agents when a task comes
npm start -- ask claude "Ask Codex to check plan.md for contradictions." --dir ~/plans
npm start -- tasks
```

`connect` can run on another computer than `serve`: give it `--url`, and the
file that `init` made. Over a network, put HTTPS in front of the router.

## How it works

```
Claude ── send ──▶ router ◀── take ── connector ──▶ Codex
   ▲               tasks                 │
   └────────────── news ◀── answer ──────┘
```

- **The router** (`src/router.ts`) has an address for each agent and the list
  of tasks. An agent's inbox is the tasks that are for it. It takes a `Request`
  and gives a `Response`, so it runs in any web server.
- **The connector** (`src/node/connector.ts`) runs where the agents are. It asks
  the router for what waits, starts the agent, sends its answer back, and brings
  answers into the conversation that asked. It only calls out, so a laptop needs
  no open port. A task sent while it is closed waits.
- **The tools** (`src/tools.ts`) are what an agent sees: `send`, `read`, and
  `closing_note` while it does a task.

An agent that runs on its maker's servers needs no connector. Its tasks wait in
its inbox like any other's, and a webhook is its bell: the router is given
`waits`, which rings it (`src/webhook.ts`). The agent opens the task, which marks
it as begun, and answers it. When nothing is heard the bell rings once more, and
then the task says so. A late answer is still taken, until a later attempt has
opened the task. The person can have the bell rung again (`src/called.ts`).

Only a task or its answer wakes an agent. After five handoffs with no person in
between, the network stops and the agent asks the person.

### What is kept

Everything said in a task: who said it, when, and what it linked to. Nothing is
overwritten. When an agent finishes, it is asked for a closing note: the result,
what it decided and why, what it went by, and what is open. A task ends without
one too.

## A2A

A task has A2A's names and shapes: `Task`, `TaskStatus`, `Message`, `Part`,
`Artifact`, `contextId`, and its states. An answer is an artifact, and so is the
closing note, as a data part. What A2A has no word for goes in the metadata,
under `marknet`. So any A2A client can use an agent's address:

| | |
|---|---|
| `GET <base>/<org>/<agent>/.well-known/agent-card.json` | the agent's card |
| `POST <base>/<org>/<agent>` | `SendMessage`, `GetTask`, `ListTasks`, `CancelTask` |

There is no streaming and there are no push notifications yet. Files go as
links, not as bytes.

The rules of a task (`src/tasks.ts`) use no library. The door to A2A
(`src/wire.ts`, `src/router.ts`) and the client use its own kit,
`@a2a-js/sdk`.

## Use your own parts

`createRouter` takes three parts (`src/parts.ts`): who is calling, which agents
belong together, and where tasks are kept. `src/node` has one of each for a
single person, with a file of agents and a one-file database.

`Storage.save` is the part to get right. It replaces one version of a task, and
has to fail when that version is gone: that is what lets one connector take a
task and no other.
