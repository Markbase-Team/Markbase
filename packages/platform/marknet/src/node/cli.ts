import { existsSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join, resolve } from "node:path";
import { createRouter } from "../router";
import { isOver, stateName } from "../tasks";
import { createAgentsFile, fromAgentsFile, readAgentsFile } from "./agents-file";
import { askAgent, CLI_AGENTS, cliHost } from "./cli-host";
import { Connector, type Conversation } from "./connector";
import { serve } from "./serve";
import { sqliteStorage } from "./sqlite-storage";

// The network by itself: a router and a connector for one person's agents, on
// one computer or two.

const USAGE = `marknet, an open network for agents, over A2A

  init                     make agents.json: your agents, with a key for each
  serve                    run the router
  connect                  run your agents here when a task comes for them
  ask <agent> "<words>"    ask one of them something, and stay until every answer is back
  tasks                    list the tasks
  cancel <id>              stop one

  --file <path>   agents.json (default: ~/.marknet.json)
  --db <path>     where the router keeps tasks (default: ~/.marknet.db)
  --port <n>      the router's port (default: 4310)
  --url <address> the router's address, when it is on another computer
  --dir <path>    the folder the agents work in (default: this one)`;

const args = process.argv.slice(2);
const words: string[] = [];
const flags: { [name: string]: string } = {};
for (let i = 0; i < args.length; i++) {
  if (args[i].startsWith("--") && i + 1 < args.length) flags[args[i].slice(2)] = args[++i];
  else words.push(args[i]);
}
const [command, ...rest] = words;
const file = resolve(flags.file ?? join(homedir(), ".marknet.json"));
const db = resolve(flags.db ?? join(homedir(), ".marknet.db"));
const port = Number(flags.port ?? 4310);
const url = (flags.url ?? `http://127.0.0.1:${port}`).replace(/\/$/, "");
const cwd = resolve(flags.dir ?? ".");

function agents() {
  if (!existsSync(file)) throw new Error(`There is no ${file}. Run: marknet init`);
  return readAgentsFile(file);
}

function connector(name: string, deliver: Parameters<typeof cliHost>[0]["deliver"], run: readonly string[]): Connector {
  const { key } = agents();
  const signed: typeof fetch = (to, init) => {
    const headers = new Headers(init?.headers);
    headers.set("authorization", `Bearer ${key}`);
    return fetch(to, { ...init, headers });
  };
  return new Connector({ url, fetch: signed, id: `${hostname()}:${name}`, agents: run, host: cliHost({ cwd, deliver }), log: (m) => console.error(m), pollMs: 2_000 });
}

/** One conversation with an agent, which goes on while it waits for others. */
async function ask(agent: string, prompt: string): Promise<void> {
  if (!CLI_AGENTS.includes(agent)) throw new Error(`Ask one of: ${CLI_AGENTS.join(", ")}`);
  const here = "ask";
  let session: string | null = null;
  let held: Conversation | null = null;
  let busy = false;
  const say = async (text: string): Promise<void> => {
    busy = true;
    const result = await askAgent(agent, { cwd, prompt: text, resume: session, tools: held!.tools });
    busy = false;
    session = result.conversation ?? session;
    console.log(`\n${result.failed ?? result.said}`);
  };
  const c = connector(
    `ask-${process.pid}`,
    async ({ task, prompt: news }) => {
      if (busy) return "later";
      held!.wokenBy(task.id);
      await say(news);
      return "delivered";
    },
    []
  );
  await c.start();
  held = c.conversation(agent, null, () => here);
  await say(prompt);
  const mine = async () => (await c.client.tasks(agent)).filter((t) => t.returnTo?.connector === `${hostname()}:ask-${process.pid}`);
  // Until none is under way, and each answer has been told.
  while ((await mine()).some((t) => !isOver(t) || !t.told)) await new Promise((r) => setTimeout(r, 1_000));
  c.stop();
}

async function main(): Promise<void> {
  switch (command) {
    case "init": {
      createAgentsFile(file);
      return console.log(`Made ${file}. It holds your keys: keep it to yourself.`);
    }
    case "serve": {
      const members = fromAgentsFile(agents());
      await serve(createRouter({ ...members, storage: sqliteStorage(db), base: () => url }), { port });
      return console.log(`The router is at ${url}`);
    }
    case "connect": {
      await connector("connect", async () => "gone", CLI_AGENTS).start();
      return console.log(`Your agents work in ${cwd}`);
    }
    case "ask":
      return ask(rest[0] ?? "", rest.slice(1).join(" "));
    case "tasks": {
      for (const t of await connector("list", async () => "gone", []).client.tasks()) console.log(`${t.id}  ${(t.from ?? "you").padEnd(8)} to ${t.to.padEnd(8)} ${stateName(t.status.state).padEnd(14)} ${t.title}`);
      return;
    }
    case "cancel":
      await connector("cancel", async () => "gone", []).client.cancel(rest[0] ?? "");
      return console.log("Canceled.");
    default:
      console.log(USAGE);
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
