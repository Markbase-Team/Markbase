import { logFailure } from "@markbase/shared/failure";
import type { HostedFile, HostedModel } from "@markbase/shared/docs";
import type { JsonObject } from "@markbase/shared/json";
import { fetchWithTimeout, TRANSFER_TIMEOUT_MS } from "@markbase/shared/timeout-fetch";
import { runLimit } from "./dream-limit";

// Markdream, the service that dreams. Markbase is its one caller: it starts a run
// of a vault, and collects what the run found. The run reads the vault from
// Markbase (dream-source.ts), and Markdream keeps no copy of it.

/** An exact passage of a text: its words, a little of what is around them, and the line it was on. */
export interface MarkdreamAnchor {
  exact: string;
  prefix: string;
  suffix: string;
  line: number;
}

/** A passage of a document or of a dream page, or the whole of it (no anchor). */
export interface MarkdreamPlace {
  in: "document" | "page";
  id: string;
  title: string;
  anchor: MarkdreamAnchor | null;
}

export interface MarkdreamTarget extends MarkdreamPlace {
  /** What to put where the anchor is, when it is safe to put there. */
  newText?: string;
  unaccepted?: true;
  into?: string;
}

/** One thing a run found. The kinds about documents are `conflict` and `outdated`; the rest are about the dream's own pages. */
export interface MarkdreamFinding {
  /** The same on every run that finds it. */
  id: string;
  kind: "conflict" | "outdated" | "unfilled_page" | "missing_page" | "missing_link" | "broken_link" | "orphan_page" | "stale_citation" | "unchecked_citation" | "mixed_page";
  action: "add" | "change" | "merge" | "split" | "archive";
  reason: string;
  title?: string;
  /** The day it holds from, when that is still to come. */
  from?: string;
  targets: MarkdreamTarget[];
  evidence: MarkdreamPlace[];
}

/** A page that is not as the run found it. `base`: what it said then. `removed`: it held only what may not be read any more. */
export type MarkdreamPage =
  | { id: string; status: "live"; slug: string; title: string; text: string; base?: string }
  | { id: string; status: "merged" | "archived" | "removed"; slug: string; title: string; into: { id: string; slug: string } | null };

/** What the dream remembers of a vault. It is Markdream's to read: here are the parts that a document made private is taken out of (dream-memory.ts). */
export interface MarkdreamMemory {
  version: 1;
  dream: {
    docs: Record<string, JsonObject>;
    pending?: Record<string, JsonObject>;
    pages: Record<string, { slug: string; mergedInto: string | null }>;
    moved: Record<string, string>;
    marks?: string[];
  };
  check: { docs: Record<string, string>; pairs: Record<string, { docs: string[] }> };
  pages: Record<string, { description: string }>;
}

export interface MarkdreamResult {
  pages: MarkdreamPage[];
  /** Every one that holds now. One that is not in it was fixed, unless a document of its was `unchecked`. */
  findings: MarkdreamFinding[];
  failed: { id: string; error: string }[];
  unchecked: string[];
  memory: MarkdreamMemory;
  /** Why it ended before it was through: it reached its spending limit. A document it did not get to is `failed` or `unchecked`. */
  endedBy?: "limit" | null;
}

/** What a run found when an agent did it (`runLimit`). It reads what it chooses, so it says what it is through with, and nothing of the rest. */
export interface MarkdreamAgentResult {
  pages: MarkdreamPage[];
  /** Only the new ones: an earlier one holds until it is in `settled`. */
  findings: MarkdreamFinding[];
  settled: string[];
  /** Of the files that changed, the ones it is through with, by document or page id. */
  done: string[];
  /** How many of them are documents that changed. Not given by a program from before it was counted. */
  read?: number;
  failed: { id: string; error: string }[];
  /** Files filled in from people's templates, by the template's id. Not given by a program from before there were any. */
  filled?: { template: string; text: string; /** What it said when the run read it. Left out for a new one. */ base?: string }[];
  /** The templates it is through with, whether or not there was anything new to say. */
  templates?: string[];
  /** Why it ended before it was through with all of them. */
  endedBy: "limit" | "model" | null;
  /** Where to look for what: a line for each topic, with the page or the document it is in. Not given by a program from before there was one. */
  start?: string[];
  /** What agents searched for and no document answers. Not given when the run did not look. */
  missing?: string[];
}

export interface MarkdreamRun {
  id: string;
  status: "queued" | "running" | "completed" | "failed";
  progress: { stage: "dream" | "lint" | "check"; done: number; total: number } | null;
  error: string | null;
  /** Null until the run ends. `read`: the documents it read. */
  counts: { documents: number; read: number; failed: number; pages: number; findings: number } | null;
  /** In dollars. Null when it is not known. */
  cost: number | null;
  result: MarkdreamResult | MarkdreamAgentResult | null;
}

/** Markdream answered with an error. */
export class MarkdreamError extends Error {
  readonly status: number;
  /** The run in progress, when that is why it refused. */
  readonly runId: string | null;
  constructor(status: number, message: string, runId: string | null) {
    super(`Markdream: ${message}`);
    this.status = status;
    this.runId = runId;
  }
}

/** What an account gets once to spend on dreams, and what they are charged at. */
export interface DreamPrice {
  /** The credit, in dollars, as its owner sees it (`MARKDREAM_CREDIT`). */
  credit: number;
  /** What a run is charged for each dollar its models cost (`MARKDREAM_RATE`). */
  rate: number;
  /** What the runs on a credit may cost us in a day, over all accounts, in dollars (`MARKDREAM_DAILY_LIMIT`). Infinity without one: then the credits alone limit them. */
  daily: number;
}

/**
 * What the settings say, and which of them are missing or wrong. A missing
 * credit or rate is not guessed.
 */
function settings(): DreamPrice & { wrong: string[] } {
  const wrong: string[] = [];
  const read = <T>(name: string, what: string, parse: (given: string) => T | null, missing?: T): T => {
    const given = process.env[name]?.trim();
    if (!given && missing !== undefined) return missing;
    const value = given ? parse(given) : null;
    if (value === null) wrong.push(`${name} is ${given ? "not valid" : "missing"}: it is ${what}`);
    return value as T;
  };
  const dollars = (least: (n: number) => boolean) => (given: string) => (Number.isFinite(Number(given)) && least(Number(given)) ? Number(given) : null);
  const credit = read("MARKDREAM_CREDIT", "the dollars an account gets once for dreams, 0 or more", dollars((n) => n >= 0));
  const rate = read("MARKDREAM_RATE", "what a run is charged for each dollar it cost, above 0", dollars((n) => n > 0));
  const daily = read("MARKDREAM_DAILY_LIMIT", "the dollars that the dreams of a day may cost, 0 or more", dollars((n) => n >= 0), Infinity);
  return { credit, rate, daily, wrong };
}

/**
 * What Markbase spends in a day on the agent it runs for accounts
 * (hosted-agent.ts), over all of them, in dollars. Null: this instance has no
 * such agent. There is none until someone has said what it may cost.
 */
export function hostedAgentDaily(): number | null {
  const given = process.env.HOSTED_AGENT_DAILY_LIMIT?.trim();
  if (!given || !process.env.MARKDREAM_URL || !process.env.MARKDREAM_API_KEY) return null;
  const daily = Number(given);
  if (daily > 0 && Number.isFinite(daily)) return daily;
  if (toldDaily !== given) logFailure("the hosted agent is off", new Error("HOSTED_AGENT_DAILY_LIMIT is not valid: it is the dollars it may cost in a day, above 0"));
  toldDaily = given;
  return null;
}

let toldDaily = "";
let told = "";

/** Is a Markdream set up for this instance? Without one there is no dream, nor while a setting is missing or wrong: the log says which. */
export function markdreamConfigured(): boolean {
  if (!process.env.MARKDREAM_URL || !process.env.MARKDREAM_API_KEY) return false;
  const wrong = settings().wrong.join("; ");
  if (wrong && wrong !== told) logFailure("dreams are off", new Error(wrong));
  told = wrong;
  return !wrong;
}

export function dreamPrice(): DreamPrice {
  const { wrong, ...price } = settings();
  if (wrong.length > 0) throw new Error(wrong.join("; "));
  return price;
}

/** The most one run may cost, in dollars, whatever is left of a credit. */
export async function mostForRun(): Promise<number> {
  const { credit, rate } = dreamPrice();
  return Math.min(credit / rate, (await runLimit()) ?? Infinity);
}

/** What a chat with the hosted agent is started with. The service's README has the rest. */
export interface MarkdreamChat {
  system: string;
  /** `files` are what it is shown with a message: images and PDFs. */
  messages: { role: "user" | "assistant"; text: string; files?: HostedFile[] }[];
  tools: { name: string; description: string; input: JsonObject }[];
  source: { url: string; key: string };
  limit: number;
  web: boolean;
  /** One of `hostedModels`; left out, the first of them. */
  model?: string;
}

/** What it answers, a JSON object on each line. */
export type MarkdreamChatEvent =
  | { type: "model"; model: string }
  | { type: "text"; text: string }
  | { type: "tool"; id: string; name: string }
  | { type: "tool-input"; id: string; delta: string }
  | { type: "tool-call"; id: string; name: string; input: JsonObject }
  | { type: "tool-result"; id: string; refused: boolean }
  | { type: "cost"; cost: number }
  | { type: "ping" }
  | { type: "end"; end: "done" | "limit" | "steps" | "cut" | "declined" | "heavy"; cost: number }
  | { type: "failed"; cost: number };

/** How long the list of models is taken as it was. */
const MODELS_MS = 5 * 60_000;
/** The page waits for the list, and does without one that is slow to come. */
const MODELS_TIMEOUT_MS = 3_000;
let models: { list: HostedModel[]; until: number } | null = null;

/** The models the hosted agent can work with, its own choice first. None where the service cannot say: then there is nothing to choose. */
export async function hostedModels(): Promise<HostedModel[]> {
  if (models && Date.now() < models.until) return models.list;
  try {
    const res = await fetchWithTimeout(`${serviceUrl()}/v1/chats/models`, { headers: serviceHeaders(), timeoutMs: MODELS_TIMEOUT_MS });
    // A service from before there was a choice.
    if (!res.ok && res.status !== 404) throw new MarkdreamError(res.status, `the models were answered ${res.status}`, null);
    models = { list: res.ok ? ((await res.json()) as { models: HostedModel[] }).models : [], until: Date.now() + MODELS_MS };
  } catch (e) {
    logFailure("the hosted agent's models", e as Error);
    return models?.list ?? [];
  }
  return models.list;
}

/** Open a chat, and read what comes of it as it comes. It stops when `signal` says so: there is no deadline of its own. */
export async function* markdreamChat(chat: MarkdreamChat, signal: AbortSignal): AsyncGenerator<MarkdreamChatEvent> {
  const res = await fetch(`${serviceUrl()}/v1/chats`, { method: "POST", headers: serviceHeaders(), body: JSON.stringify(chat), signal });
  if (!res.ok || !res.body) throw new MarkdreamError(res.status, `a chat was answered ${res.status}`, null);
  const decoder = new TextDecoder();
  let rest = "";
  for await (const bytes of res.body as unknown as AsyncIterable<Uint8Array>) {
    const lines = (rest + decoder.decode(bytes, { stream: true })).split("\n");
    rest = lines.pop()!;
    for (const line of lines) if (line) yield JSON.parse(line) as MarkdreamChatEvent;
  }
}

const serviceUrl = () => process.env.MARKDREAM_URL!.replace(/\/$/, "");
const serviceHeaders = () => ({ authorization: `Bearer ${process.env.MARKDREAM_API_KEY}`, "content-type": "application/json" });

async function call<T>(method: string, vault: string, path: string, body?: object): Promise<T> {
  if (!markdreamConfigured()) throw new Error("Markdream is not set up");
  const res = await fetchWithTimeout(`${serviceUrl()}/v1/vaults/${vault}/runs${path}`, {
    method,
    headers: serviceHeaders(),
    ...(body && { body: JSON.stringify(body) }),
    timeoutMs: TRANSFER_TIMEOUT_MS,
  });
  if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T;
  const answer = (await res.json().catch(() => ({}))) as JsonObject;
  throw new MarkdreamError(res.status, typeof answer.error === "string" ? answer.error : `answered ${res.status}`, typeof answer.runId === "string" ? answer.runId : null);
}

export const markdream = {
  /** Start a run of a vault. `source` is where it reads the vault, and the key it reads it with. `most`: the dollars it may spend, when its owner has only so many left. */
  start: async (vault: string, source: { url: string; key: string }, memory: MarkdreamMemory | null, most: number | null = null) => {
    const agent = await runLimit();
    const limit = most === null ? {} : { limit: most };
    return call<MarkdreamRun>("POST", vault, "", { source, memory, ...(agent === null ? limit : { agent: { limit: Math.min(agent, most ?? agent) } }) });
  },
  run: (vault: string, id: string) => call<MarkdreamRun>("GET", vault, `/${id}`),
  /** Forget a run's result, once it is saved. */
  drop: (vault: string, id: string) => call<void>("DELETE", vault, `/${id}`),
};
