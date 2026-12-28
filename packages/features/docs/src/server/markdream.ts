import type { JsonObject } from "@markbase/shared/json";
import { fetchWithTimeout, TRANSFER_TIMEOUT_MS } from "@markbase/shared/timeout-fetch";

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

/** What a run found when an agent did it (`MARKDREAM_AGENT_LIMIT`). It reads what it chooses, so it says what it is through with, and nothing of the rest. */
export interface MarkdreamAgentResult {
  pages: MarkdreamPage[];
  /** Only the new ones: an earlier one holds until it is in `settled`. */
  findings: MarkdreamFinding[];
  settled: string[];
  /** Of the files that changed, the ones it is through with, by document or page id. */
  done: string[];
  failed: { id: string; error: string }[];
  /** Why it ended before it was through with all of them. */
  endedBy: "limit" | "model" | null;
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

/** Is a Markdream set up for this instance? Without one there is no dream. */
export const markdreamConfigured = (): boolean => Boolean(process.env.MARKDREAM_URL && process.env.MARKDREAM_API_KEY);

/** Dollars a run may cost when an agent does it. Null, when it is not set: Markdream's fixed steps do the runs. */
function agentLimit(): number | null {
  const given = process.env.MARKDREAM_AGENT_LIMIT;
  if (!given) return null;
  const limit = Number(given);
  if (!(limit > 0)) throw new Error("MARKDREAM_AGENT_LIMIT is the dollars a run may spend, a number above 0");
  return limit;
}

/** What an account gets once to spend on dreams, and what they are charged at. */
export interface DreamPrice {
  /** The credit, in dollars, as its owner sees it (`MARKDREAM_CREDIT`). */
  credit: number;
  /** What a run is charged for each dollar its models cost (`MARKDREAM_RATE`). */
  rate: number;
  /** What the runs on a credit may cost us in a day, over all accounts, in dollars (`MARKDREAM_DAILY_LIMIT`). */
  daily: number;
  /** The most one run may cost, in dollars, whatever is left of a credit. */
  run: number;
  /** The day dreams were first offered here (`MARKDREAM_LIVE_SINCE`), when that is said. */
  since: Date | null;
}

export function dreamPrice(): DreamPrice {
  const { MARKDREAM_CREDIT, MARKDREAM_RATE, MARKDREAM_DAILY_LIMIT, MARKDREAM_LIVE_SINCE: day } = process.env;
  const credit = Number(MARKDREAM_CREDIT || 1);
  if (!(credit >= 0)) throw new Error("MARKDREAM_CREDIT is the dollars an account gets for dreams, a number");
  const rate = Number(MARKDREAM_RATE || 1);
  if (!(rate > 0)) throw new Error("MARKDREAM_RATE is what a run is charged for each dollar it cost, a number above 0");
  const daily = Number(MARKDREAM_DAILY_LIMIT || 5);
  if (!(daily >= 0)) throw new Error("MARKDREAM_DAILY_LIMIT is the dollars the free dreams of a day may cost, a number");
  const since = day ? new Date(day) : null;
  if (since && Number.isNaN(since.getTime())) throw new Error("MARKDREAM_LIVE_SINCE is the day dreams were first offered, like 2027-01-31");
  return { credit, rate, daily, run: Math.min(credit / rate, agentLimit() ?? Infinity), since };
}

async function call<T>(method: string, vault: string, path: string, body?: object): Promise<T> {
  if (!markdreamConfigured()) throw new Error("MARKDREAM_URL and MARKDREAM_API_KEY are not set");
  const res = await fetchWithTimeout(`${process.env.MARKDREAM_URL!.replace(/\/$/, "")}/v1/vaults/${vault}/runs${path}`, {
    method,
    headers: { authorization: `Bearer ${process.env.MARKDREAM_API_KEY}`, "content-type": "application/json" },
    ...(body && { body: JSON.stringify(body) }),
    timeoutMs: TRANSFER_TIMEOUT_MS,
  });
  if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T;
  const answer = (await res.json().catch(() => ({}))) as JsonObject;
  throw new MarkdreamError(res.status, typeof answer.error === "string" ? answer.error : `answered ${res.status}`, typeof answer.runId === "string" ? answer.runId : null);
}

export const markdream = {
  /** Start a run of a vault. `source` is where it reads the vault, and the key it reads it with. `most`: the dollars it may spend, when its owner has only so many left. */
  start: (vault: string, source: { url: string; key: string }, memory: MarkdreamMemory | null, most: number | null = null) => {
    const agent = agentLimit();
    const limit = most === null ? {} : { limit: most };
    return call<MarkdreamRun>("POST", vault, "", { source, memory, ...(agent === null ? limit : { agent: { limit: Math.min(agent, most ?? agent) } }) });
  },
  run: (vault: string, id: string) => call<MarkdreamRun>("GET", vault, `/${id}`),
  /** Forget a run's result, once it is saved. */
  drop: (vault: string, id: string) => call<void>("DELETE", vault, `/${id}`),
};
