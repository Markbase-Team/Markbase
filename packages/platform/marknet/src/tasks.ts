// What a task is, and what may happen to it. Pure: no clock of its own, no
// database, no network. The router applies these rules, whatever stores the tasks.
//
// An agent's inbox is not a thing of its own: it is the list of the tasks whose
// receiver is that agent.

// The names and shapes of a task are A2A's (https://a2a-protocol.org, version
// 1.0): TaskState, TaskStatus, Message, Part, Artifact, contextId. What A2A has
// no word for stands beside them in AgentTask, and travels as metadata (./wire.ts).

import type { Called } from "./called";

export const TASK_STATES = ["TASK_STATE_SUBMITTED", "TASK_STATE_WORKING", "TASK_STATE_INPUT_REQUIRED", "TASK_STATE_COMPLETED", "TASK_STATE_FAILED", "TASK_STATE_CANCELED"] as const;
/** The states a task has here. A2A has two more, which no rule of ours leads to. */
export type TaskState = (typeof TASK_STATES)[number];
export const OPEN_STATES: readonly TaskState[] = ["TASK_STATE_SUBMITTED", "TASK_STATE_WORKING", "TASK_STATE_INPUT_REQUIRED"];

export const isOver = (task: { status: { state: TaskState } }): boolean => !OPEN_STATES.includes(task.status.state);

/** A piece of a message: words, data, or the address of something. One of the three is there. */
export interface Part {
  text?: string;
  data?: unknown;
  url?: string;
  /** What is at the address. */
  filename?: string;
  mediaType?: string;
  /** `quote`: the passage that matters of what is at the address. */
  metadata?: { [key: string]: unknown };
}

export interface Message {
  messageId: string;
  /** The user is whoever sent the task, which may be an agent too. */
  role: "ROLE_USER" | "ROLE_AGENT";
  parts: Part[];
  /** When it was said. A2A has no field for it: it travels as metadata. */
  sentAt: string;
}

/** What came of a task: its agent's answer. */
export interface Artifact {
  artifactId: string;
  name?: string;
  parts: Part[];
  sentAt: string;
}

export interface TaskStatus {
  state: TaskState;
  /** What its agent asks, or why it failed. It moves to the history when the sender says more. */
  message?: Message;
  timestamp: string;
}

/** Something a message points at, in the words our tools use: a document, a page, a pull request. */
export interface TaskLink {
  url: string;
  title?: string;
  quote?: string;
}
export const partsOf = (text: string, links: readonly TaskLink[] = []): Part[] => [
  { text },
  ...links.map(({ url, title, quote }) => ({ url, ...(title && { filename: title }), ...(quote && { metadata: { quote } }) })),
];
export const textOf = (parts: readonly Part[]): string => parts.flatMap((p) => (p.text !== undefined ? [p.text] : p.data !== undefined ? [JSON.stringify(p.data, null, 2)] : [])).join("\n\n");
export const linksOf = (parts: readonly Part[]): TaskLink[] =>
  parts.flatMap(({ url, filename, metadata }) => (url ? [{ url, ...(filename && { title: filename }), ...(typeof metadata?.quote === "string" && { quote: metadata.quote }) }] : []));

/**
 * What an agent leaves behind when it ends a task, for whoever goes on from it:
 * what came out, what was decided and why, what it used, and what is open. It
 * is kept as an artifact of its own, whose one part is this as data.
 */
export interface ClosingNote {
  result: string;
  decisions: { decision: string; why: string }[];
  /** Documents and pages it went by: addresses, or paths where the work is. */
  used: string[];
  open: string[];
}
const CLOSING_NOTE = "closing-note";
const MAX_NOTE_TEXT = 2_000;
const MAX_NOTE_LINES = 20;

/** A note as an agent wrote it, as far as it is one. Null when it says nothing: a task ends without it too. */
export function readClosingNote(v: unknown): ClosingNote | null {
  const given = (v && typeof v === "object" ? v : {}) as { [key: string]: unknown };
  const line = (x: unknown) => (typeof x === "string" ? x.trim().slice(0, MAX_NOTE_TEXT) : "");
  const list = (x: unknown): unknown[] => (Array.isArray(x) ? x.slice(0, MAX_NOTE_LINES) : []);
  const note: ClosingNote = {
    result: line(given.result),
    decisions: list(given.decisions).flatMap((d) => {
      const { decision, why } = (d && typeof d === "object" ? d : { decision: d }) as { decision?: unknown; why?: unknown };
      return line(decision) ? [{ decision: line(decision), why: line(why) }] : [];
    }),
    used: list(given.used).map(line).filter(Boolean),
    open: list(given.open).map(line).filter(Boolean),
  };
  return note.result || note.decisions.length || note.used.length || note.open.length ? note : null;
}
export const closingNote = (task: { artifacts: Artifact[] }): ClosingNote | null => readClosingNote(task.artifacts.filter((a) => a.name === CLOSING_NOTE).at(-1)?.parts[0]?.data);

/** The note to read, without its result, which the answer says in full. */
export function noteText({ decisions, used, open }: ClosingNote): string {
  const part = (title: string, lines: string[]) => (lines.length === 0 ? [] : [`**${title}**\n${lines.map((l) => `- ${l}`).join("\n")}`]);
  return [...part("Decided", decisions.map((d) => (d.why ? `${d.decision} (${d.why})` : d.decision))), ...part("Went by", used), ...part("Still open", open)].join("\n\n");
}

/** Where the answer goes back to: one conversation, which one connector can reach. */
export interface ReturnTo {
  connector: string;
  conversation: string;
}

/** Who is doing it: the connector that took it, and the conversation its agent works in. */
export interface Work {
  connector: string;
  conversation: string | null;
  /** How many times it was begun. */
  tries: number;
  /** For an agent that is called, and does not ask for its tasks (./called.ts). */
  called?: Called;
}

export interface AgentTask {
  id: string;
  /** The organization both agents are in. */
  org: string;
  /** Tasks about one thing share a context: a new task can go on from one that is over. */
  contextId: string;
  /** The agent that sent it, or null for a person or a client that is no agent here. */
  from: string | null;
  /** The agent that does it. */
  to: string;
  /** The address it came through. Today each address is one agent's. */
  address: string;
  status: TaskStatus;
  history: Message[];
  artifacts: Artifact[];
  /** How many times agents handed work on since a person last said something. */
  handoffs: number;
  /** Where the work is, in the words of whoever runs the agents: a folder, a vault. */
  place: string | null;
  returnTo: ReturnTo | null;
  work: Work | null;
  /** Whether the conversation that sent it has been told how it stands now. */
  told: boolean;
  /** Goes up by one with each change, so that two changes at once cannot both happen. */
  version: number;
  createdAt: string;
  updatedAt: string;
}

/** An agent may hand work on this many times before a person has to say something. */
export const HANDOFF_LIMIT = 5;
export const MAX_TEXT = 50_000;
export const MAX_LINKS = 20;
/** Tasks of one organization that are not over. */
export const MAX_OPEN = 50;
/** A task whose connector went away while it worked is begun again this many times in all. */
const MAX_TRIES = 2;

/** A change the rules do not allow. The message is for the agent that asked for it. */
export class Refused extends Error {}

export interface NewTask {
  id: string;
  org: string;
  contextId: string;
  from: string | null;
  to: string;
  address: string;
  message: Pick<Message, "messageId" | "parts">;
  place: string | null;
  returnTo: ReturnTo | null;
  /** The handoffs of the task that woke the sender, or null when a person did. */
  wokenBy: number | null;
  /** For your information: it is over as it is made, and wakes nobody. */
  note: boolean;
}

/** One more handoff than what woke the sender; none when that was a person. */
function handoffsAfter(wokenBy: number | null): number {
  if (wokenBy === null) return 0;
  if (wokenBy >= HANDOFF_LIMIT)
    throw new Refused(`Agents have handed this on ${HANDOFF_LIMIT} times with no person in between, so it stops here. Tell the person where it stands and ask whether to go on.`);
  return wokenBy + 1;
}

function checked({ messageId, parts }: NewTask["message"], now: string): Message {
  const text = textOf(parts);
  if (!text.trim()) throw new Refused("The message has no text.");
  if (text.length > MAX_TEXT) throw new Refused(`The message is longer than ${MAX_TEXT} characters. Put it in a document and send its link.`);
  if (linksOf(parts).length > MAX_LINKS) throw new Refused(`A message takes ${MAX_LINKS} links.`);
  return { messageId, role: "ROLE_USER", parts, sentAt: now };
}

export function newTask(t: NewTask, now: string): AgentTask {
  if (t.from === t.to) throw new Refused("An agent cannot send a task to itself.");
  const { message, wokenBy, note, ...rest } = t;
  return {
    ...rest,
    status: { state: note ? "TASK_STATE_COMPLETED" : "TASK_STATE_SUBMITTED", timestamp: now },
    history: [checked(message, now)],
    artifacts: [],
    handoffs: note ? 0 : handoffsAfter(wokenBy),
    work: null,
    told: true,
    version: 1,
    createdAt: now,
    updatedAt: now,
  };
}

/** The task with a change, as its next version. */
export const changed = (task: AgentTask, change: Partial<AgentTask>, now: string): AgentTask => ({ ...task, ...change, version: task.version + 1, updatedAt: now });

/** The history, with what its agent asked last: nothing said in a task is lost when its status changes. */
const withQuestion = ({ history, status }: AgentTask): Message[] => [...history, ...(status.message ? [status.message] : [])];

/** The sender says more: the answer to what its agent asked, or an addition before anyone has begun. */
export function sayMore(task: AgentTask, message: NewTask["message"], wokenBy: number | null, now: string): AgentTask {
  const { state } = task.status;
  if (isOver(task)) throw new Refused("That task is over. Send a new one.");
  if (state === "TASK_STATE_WORKING") throw new Refused("It is being worked on, and cannot be added to until it is answered. Wait for the answer, then send a new task.");
  const history = [...withQuestion(task), checked(message, now)];
  const handoffs = state === "TASK_STATE_INPUT_REQUIRED" ? handoffsAfter(wokenBy) : task.handoffs;
  return changed(task, { history, handoffs, status: { state: "TASK_STATE_SUBMITTED", timestamp: now }, told: true }, now);
}

/** A connector begins it. */
export function take(task: AgentTask, connector: string, now: string): AgentTask {
  const tries = task.status.state === "TASK_STATE_WORKING" ? (task.work?.tries ?? 0) + 1 : 1;
  return changed(task, { status: { state: "TASK_STATE_WORKING", timestamp: now }, work: { connector, conversation: task.work?.connector === connector ? task.work.conversation : null, tries } }, now);
}

/** A task this connector took and no longer knows of: it was closed in the middle. */
export const wasDropped = (task: AgentTask, connector: string, running: readonly string[]): boolean =>
  task.status.state === "TASK_STATE_WORKING" && task.work?.connector === connector && !running.includes(task.id);
export const mayRetry = (task: AgentTask): boolean => (task.work?.tries ?? 0) < MAX_TRIES;

/** How its agent can end its turn: with an answer, without one, or with a question. */
export const ANSWER_STATES = ["TASK_STATE_COMPLETED", "TASK_STATE_FAILED", "TASK_STATE_INPUT_REQUIRED"] as const;
export interface Answer {
  state: (typeof ANSWER_STATES)[number];
  /** The id of the message or artifact that is made of it. */
  id: string;
  text: string;
  /** The conversation the work is in, for going on with it. */
  conversation: string | null;
  note?: ClosingNote | null;
}

/** Its agent answers, fails, or asks the sender something. */
export function answer(task: AgentTask, connector: string, { state, id, text, conversation, note }: Answer, now: string): AgentTask {
  if (task.status.state !== "TASK_STATE_WORKING" || task.work?.connector !== connector) throw new Refused(`This task is ${stateName(task.status.state)}, and not being worked on here.`);
  const parts = partsOf(text.trim() ? text.slice(0, MAX_TEXT) : "(no answer)");
  const status: TaskStatus = { state, timestamp: now, ...(state !== "TASK_STATE_COMPLETED" && { message: { messageId: id, role: "ROLE_AGENT", parts, sentAt: now } }) };
  const artifacts: Artifact[] = [
    ...task.artifacts,
    ...(state === "TASK_STATE_COMPLETED" ? [{ artifactId: id, name: "answer", parts, sentAt: now }] : []),
    // A question ends nothing, so there is nothing to close.
    ...(note && state !== "TASK_STATE_INPUT_REQUIRED" ? [{ artifactId: `${id}-note`, name: CLOSING_NOTE, parts: [{ data: note }], sentAt: now }] : []),
  ];
  return changed(task, { status, artifacts, work: { ...task.work, conversation }, told: false }, now);
}

export function cancel(task: AgentTask, now: string): AgentTask {
  if (isOver(task)) throw new Refused("That task is over already.");
  return changed(task, { history: withQuestion(task), status: { state: "TASK_STATE_CANCELED", timestamp: now }, told: false }, now);
}

export const markTold = (task: AgentTask, now: string): AgentTask => changed(task, { told: true }, now);

/** A state in a word: "working", "input required". */
export const stateName = (state: TaskState): string => state.slice("TASK_STATE_".length).toLowerCase().replace("_", " ");

/** A task in one line: how its first message opens. */
export function titleOf(task: Pick<AgentTask, "history">): string {
  const line = textOf(task.history[0]?.parts ?? []).trim().split("\n")[0].replace(/^#+\s*/, "");
  return line.length > 90 ? `${line.slice(0, 89).trimEnd()}…` : line;
}

type Said = Pick<AgentTask, "history" | "status" | "artifacts">;
/** Everything said in a task, in order, wherever A2A keeps it. Its closing note is apart: `closingNote`. */
export const allSaid = ({ history, status, artifacts }: Said): Pick<Message, "role" | "parts" | "sentAt">[] => [
  ...history,
  ...(status.message ? [status.message] : []),
  ...artifacts.filter((a) => a.name !== CLOSING_NOTE).map(({ parts, sentAt }) => ({ role: "ROLE_AGENT" as const, parts, sentAt })),
];

/** What its agent said last: the answer, the question, or why it failed. */
export const lastAnswer = (task: Said): Part[] | null =>
  allSaid(task)
    .filter((m) => m.role === "ROLE_AGENT")
    .at(-1)?.parts ?? null;
