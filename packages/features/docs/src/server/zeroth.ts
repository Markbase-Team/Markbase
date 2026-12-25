import type { JsonObject } from "@markbase/shared/json";
import { fetchWithTimeout, TRANSFER_TIMEOUT_MS } from "@markbase/shared/timeout-fetch";

// Zeroth, the service that dreams. Markbase is its one caller: it starts a run
// of a vault, and collects what the run found. The run reads the vault from
// Markbase (dream-source.ts), and Zeroth keeps no copy of it.

/** An exact passage of a text: its words, a little of what is around them, and the line it was on. */
export interface ZerothAnchor {
  exact: string;
  prefix: string;
  suffix: string;
  line: number;
}

/** A passage of a document or of a dream page, or the whole of it (no anchor). */
export interface ZerothPlace {
  in: "document" | "page";
  id: string;
  title: string;
  anchor: ZerothAnchor | null;
}

export interface ZerothTarget extends ZerothPlace {
  /** What to put where the anchor is, when it is safe to put there. */
  newText?: string;
  unaccepted?: true;
  into?: string;
}

/** One thing a run found. The kinds about documents are `conflict` and `outdated`; the rest are about the dream's own pages. */
export interface ZerothFinding {
  /** The same on every run that finds it. */
  id: string;
  kind: "conflict" | "outdated" | "unfilled_page" | "missing_page" | "missing_link" | "broken_link" | "orphan_page" | "stale_citation" | "unchecked_citation" | "mixed_page";
  action: "add" | "change" | "merge" | "split" | "archive";
  reason: string;
  title?: string;
  /** The day it holds from, when that is still to come. */
  from?: string;
  targets: ZerothTarget[];
  evidence: ZerothPlace[];
}

/** A page that is not as the run found it. `base`: what it said then. `removed`: it held only what may not be read any more. */
export type ZerothPage =
  | { id: string; status: "live"; slug: string; title: string; text: string; base?: string }
  | { id: string; status: "merged" | "archived" | "removed"; slug: string; title: string; into: { id: string; slug: string } | null };

/** What the dream remembers of a vault. It is Zeroth's to read: here are the parts that a document made private is taken out of (dream-memory.ts). */
export interface ZerothMemory {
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

export interface ZerothResult {
  pages: ZerothPage[];
  /** Every one that holds now. One that is not in it was fixed, unless a document of its was `unchecked`. */
  findings: ZerothFinding[];
  failed: { id: string; error: string }[];
  unchecked: string[];
  memory: ZerothMemory;
  /** Why it ended before it was through: it reached its spending limit. A document it did not get to is `failed` or `unchecked`. */
  endedBy?: "limit" | null;
}

/** What a run found when an agent did it (`ZEROTH_AGENT_LIMIT`). It reads what it chooses, so it says what it is through with, and nothing of the rest. */
export interface ZerothAgentResult {
  pages: ZerothPage[];
  /** Only the new ones: an earlier one holds until it is in `settled`. */
  findings: ZerothFinding[];
  settled: string[];
  /** Of the files that changed, the ones it is through with, by document or page id. */
  done: string[];
  failed: { id: string; error: string }[];
  /** Why it ended before it was through with all of them. */
  endedBy: "limit" | "model" | null;
}

export interface ZerothRun {
  id: string;
  status: "queued" | "running" | "completed" | "failed";
  progress: { stage: "dream" | "lint" | "check"; done: number; total: number } | null;
  error: string | null;
  /** Null until the run ends. `read`: the documents it read. */
  counts: { documents: number; read: number; failed: number; pages: number; findings: number } | null;
  /** In dollars. Null when it is not known. */
  cost: number | null;
  result: ZerothResult | ZerothAgentResult | null;
}

/** Zeroth answered with an error. */
export class ZerothError extends Error {
  readonly status: number;
  /** The run in progress, when that is why it refused. */
  readonly runId: string | null;
  constructor(status: number, message: string, runId: string | null) {
    super(`Zeroth: ${message}`);
    this.status = status;
    this.runId = runId;
  }
}

/** Is a Zeroth set up for this instance? Without one there is no dream. */
export const zerothConfigured = (): boolean => Boolean(process.env.ZEROTH_URL && process.env.ZEROTH_API_KEY);

/** Dollars a run may spend when an agent does it. Null, when it is not set: Zeroth's fixed steps do the runs. */
function agentLimit(): number | null {
  const given = process.env.ZEROTH_AGENT_LIMIT;
  if (!given) return null;
  const limit = Number(given);
  if (!(limit > 0)) throw new Error("ZEROTH_AGENT_LIMIT is the dollars a run may spend, a number above 0");
  return limit;
}

async function call<T>(method: string, vault: string, path: string, body?: object): Promise<T> {
  if (!zerothConfigured()) throw new Error("ZEROTH_URL and ZEROTH_API_KEY are not set");
  const res = await fetchWithTimeout(`${process.env.ZEROTH_URL!.replace(/\/$/, "")}/v1/vaults/${vault}/runs${path}`, {
    method,
    headers: { authorization: `Bearer ${process.env.ZEROTH_API_KEY}`, "content-type": "application/json" },
    ...(body && { body: JSON.stringify(body) }),
    timeoutMs: TRANSFER_TIMEOUT_MS,
  });
  if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T;
  const answer = (await res.json().catch(() => ({}))) as JsonObject;
  throw new ZerothError(res.status, typeof answer.error === "string" ? answer.error : `answered ${res.status}`, typeof answer.runId === "string" ? answer.runId : null);
}

export const zeroth = {
  /** Start a run of a vault. `source` is where it reads the vault, and the key it reads it with. */
  start: (vault: string, source: { url: string; key: string }, memory: ZerothMemory | null) => {
    const limit = agentLimit();
    return call<ZerothRun>("POST", vault, "", { source, memory, ...(limit !== null && { agent: { limit } }) });
  },
  run: (vault: string, id: string) => call<ZerothRun>("GET", vault, `/${id}`),
  /** Forget a run's result, once it is saved. */
  drop: (vault: string, id: string) => call<void>("DELETE", vault, `/${id}`),
};
