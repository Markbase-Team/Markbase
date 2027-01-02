import { type NetworkClient } from "./client";
import { TOOL_SERVER_NAME } from "./prompts";
import { allSaid, closingNote, isOver, lastAnswer, linksOf, noteText, readClosingNote, stateName, textOf, type ClosingNote, type TaskLink } from "./tasks";
import type { TaskView } from "./router";

// The tools an agent has: `send` and `read`, which make the same calls any A2A
// client would, and `closing_note` while it does a task.

export { TOOL_SERVER_NAME };

/** The conversation a tool is called from. */
export interface ToolCaller {
  agent: string;
  /** Where the answer comes back to, in this connector's words; null while the conversation has no name yet. */
  conversation: string | null;
  place: string | null;
  /** The task that woke it, unless a person has said something since. */
  wokenBy: string | null;
  /** The task it is doing, when it was started for one. */
  doing: string | null;
}

/** What the connector does when a tool is used. */
export interface ToolHooks {
  connector: string;
  client: NetworkClient;
  agents(): Promise<{ id: string; name: string; description: string }[]>;
  /** What the `read` tool is called here, where it has another name. */
  readTool?: string;
  /** Tools of the program that runs the agents, beside these. `call` throws what the agent is to be told. */
  own?: { tools: readonly OwnTool[]; call(tool: string, input: { [key: string]: unknown }): Promise<string> };
  /** A task was sent from this conversation. */
  sent(caller: ToolCaller, task: string): void;
  /** The agent has a question for whoever gave it the task it is doing. */
  asks(task: string, question: string): void;
  /** It leaves a note to close the task it is doing with. */
  closes(task: string, note: ClosingNote): void;
}

export interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: { type: "object"; properties: { [name: string]: unknown }; required?: string[] };
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; openWorldHint: boolean };
  _meta: { [key: string]: unknown };
}

/** A tool of the program that runs the agents. */
export type OwnTool = Omit<Tool, "_meta">;

/** Claude Code keeps the tools of a server out of sight until it searches for them. These are to be known from the start. */
const SHOWN = { "anthropic/alwaysLoad": true };

const TEXTS = (description: string) => ({ type: "array", items: { type: "string" }, description });
const CLOSING_NOTE: Tool = {
  name: "closing_note",
  title: "Leave a closing note",
  description:
    "Leave a short note on the task you were given, just before your last message: what came out, what you decided and why, what you went by, and what is still open. Other agents and the person go on from it later, and do not see your work. Say only what is so, and leave out what there is none of. It does not replace your answer.",
  inputSchema: {
    type: "object",
    properties: {
      result: { type: "string", description: "What came out, in a sentence or two." },
      decisions: {
        type: "array",
        description: "Choices you made that someone could have made otherwise.",
        items: { type: "object", properties: { decision: { type: "string" }, why: { type: "string" } }, required: ["decision", "why"] },
      },
      used: TEXTS("The documents, files and pages it rests on: full addresses, or paths in the folder you work in."),
      open: TEXTS("What is not done, not known, or for the person to decide."),
    },
    required: ["result"],
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  _meta: SHOWN,
};

export async function toolsFor(caller: ToolCaller, hooks: ToolHooks): Promise<Tool[]> {
  const others = (await hooks.agents()).filter((a) => a.id !== caller.agent);
  const list = others.map((a) => `\`${a.id}\` (${a.name}: ${a.description})`).join("; ");
  return [
    {
      name: "send",
      title: "Send to another agent",
      description:
        `Give another agent of this person a task, and get its answer back in this conversation. You can reach ${list || "no other agent yet"}. ` +
        "Use it when the person asks you to hand something to another agent, or to get its opinion or review. The other agent sees only your message, not this conversation: say what to do, what is known and what to answer with, and link the documents it needs. " +
        "Unless it is said to run elsewhere, it works in the same folder as you. Do not wait or check for the answer: say that you sent it and end your turn. The answer arrives as a new message.",
      inputSchema: {
        type: "object",
        properties: {
          to: { type: "string", enum: others.map((a) => a.id), description: "The agent to send to. Leave it out with `question`." },
          text: { type: "string", description: "The task, the answer to its question, or your question. Markdown." },
          links: {
            type: "array",
            description: "What it needs to read: documents, files or pages.",
            items: {
              type: "object",
              properties: { url: { type: "string", description: "A full address, or a path in the folder you share." }, title: { type: "string" }, quote: { type: "string", description: "The passage that matters, word for word." } },
              required: ["url"],
            },
          },
          task: { type: "string", description: "The id of a task you sent before: to answer its agent's question, or to go on from one that is over." },
          note: { type: "boolean", description: "True when it is only for its information: it is not woken, and nothing comes back." },
          question: { type: "boolean", description: "True to ask whoever gave you the task you are doing now. End your turn after it; the reply arrives here." },
        },
        required: ["text"],
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      _meta: SHOWN,
    },
    {
      name: "read",
      title: "Read your tasks",
      description: "The tasks between you and the other agents of this person: what you sent and how it stands, the answers, and notes sent to you. With `task`, everything said in that one. You do not need it to get an answer, which comes by itself.",
      inputSchema: { type: "object", properties: { task: { type: "string", description: "The id of one task." } } },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      _meta: SHOWN,
    },
    ...(caller.doing ? [CLOSING_NOTE] : []),
    ...(hooks.own?.tools ?? []).map((tool) => ({ ...tool, _meta: SHOWN })),
  ];
}

type Input = { [key: string]: unknown };
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

function givenLinks(v: unknown): TaskLink[] {
  return (Array.isArray(v) ? v : []).flatMap((l: Input) => {
    const url = str(l?.url);
    return url ? [{ url, ...(str(l.title) && { title: str(l.title) }), ...(str(l.quote) && { quote: str(l.quote) }) }] : [];
  });
}

async function send(input: Input, caller: ToolCaller, hooks: ToolHooks): Promise<string> {
  const text = str(input.text);
  if (!text) throw new Error("`text` is empty.");
  const links = givenLinks(input.links);
  if (input.question === true) {
    if (!caller.doing) throw new Error("Nobody gave you a task here. Ask the person instead.");
    hooks.asks(caller.doing, [text, ...links.map((l) => l.url)].join("\n"));
    return "Your question goes back when you end your turn. End it now: the reply arrives here.";
  }
  const before = str(input.task) ? await hooks.client.task(str(input.task), caller.agent) : null;
  if (before && before.from !== caller.agent) throw new Error("You did not send that task. Your last message is its answer.");
  const to = before?.to ?? str(input.to);
  const other = (await hooks.agents()).find((a) => a.id === to && a.id !== caller.agent);
  if (!other) throw new Error(to ? `There is no agent \`${to}\` here.` : "Say which agent, in `to`.");
  const note = input.note === true;
  const goesOn = before && !isOver(before);
  const task = await hooks.client.send({
    from: caller.agent,
    to,
    text,
    links,
    ...(goesOn && { task: before.id }),
    ...(before && { contextId: before.contextId }),
    extras: {
      ...(caller.place && { place: caller.place }),
      ...(caller.conversation && { returnTo: { connector: hooks.connector, conversation: caller.conversation } }),
      ...(caller.wokenBy && { wokenBy: caller.wokenBy }),
      ...(note && { note }),
    },
  });
  if (note) return `${other.name} can read it. It is not woken, and nothing comes back.`;
  hooks.sent(caller, task);
  const back = caller.conversation ? "The answer arrives in this conversation by itself, so end your turn now and do not wait or check for it." : `Read the answer with the \`${hooks.readTool ?? "read"}\` tool and this id.`;
  return `${goesOn ? "Said" : "Sent"} to ${other.name}. Task ${task}. ${back}`;
}

const line = (t: TaskView, me: string): string => `- ${t.id} ${t.from === me ? `you to ${t.to}` : `${t.from ?? "the person"} to you`}, ${stateName(t.status.state)}: ${t.title}`;

async function read(input: Input, caller: ToolCaller, hooks: ToolHooks): Promise<string> {
  const id = str(input.task);
  if (id) {
    const t = await hooks.client.task(id, caller.agent);
    const said = allSaid(t).map((m) => `${m.role === "ROLE_USER" ? (t.from ?? "the person") : t.to}:\n${textOf(m.parts)}${linksOf(m.parts).map((l) => `\n${l.url}`).join("")}`);
    const note = closingNote(t);
    return [line(t, caller.agent), ...said, ...(note ? [`Closing note:\n${[note.result, noteText(note)].filter(Boolean).join("\n\n")}`] : [])].join("\n\n");
  }
  const tasks = (await hooks.client.tasks(caller.agent)).slice(0, 15);
  if (tasks.length === 0) return "There are no tasks between you and another agent.";
  return tasks
    .map((t) => {
      const answer = lastAnswer(t);
      return [line(t, caller.agent), ...(answer ? [`  ${textOf(answer).slice(0, 300).replace(/\n/g, "\n  ")}`] : [])].join("\n");
    })
    .join("\n");
}

function close(input: Input, caller: ToolCaller, hooks: ToolHooks): string {
  if (!caller.doing) throw new Error("Nobody gave you a task here, so there is none to close.");
  const note = readClosingNote(input);
  if (!note) throw new Error("The note says nothing. Give at least its `result`.");
  hooks.closes(caller.doing, note);
  return "Kept with the task. Now give your answer as your last message.";
}

const RUN: { [tool: string]: (input: Input, caller: ToolCaller, hooks: ToolHooks) => string | Promise<string> } = { send, read, closing_note: close };

/** Run a tool. What goes wrong is said to the agent, which can do something about it. */
export async function callTool(tool: string, input: Input, caller: ToolCaller, hooks: ToolHooks): Promise<{ text: string; isError: boolean }> {
  try {
    if (hooks.own?.tools.some((t) => t.name === tool)) return { text: await hooks.own.call(tool, input), isError: false };
    if (!Object.hasOwn(RUN, tool)) throw new Error(`There is no tool ${tool}.`);
    return { text: await RUN[tool](input, caller, hooks), isError: false };
  } catch (e) {
    return { text: e instanceof Error ? e.message : String(e), isError: true };
  }
}
