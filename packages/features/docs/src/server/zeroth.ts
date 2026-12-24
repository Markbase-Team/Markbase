import type { JsonObject } from "@markbase/shared/json";
import { fetchWithTimeout, TRANSFER_TIMEOUT_MS } from "@markbase/shared/timeout-fetch";

// Zeroth, the service that dreams. Markbase is one of its callers: it sends
// documents, starts a run, and reads the pages when the run has ended. A
// vault is one project there. Zeroth never reads a vault itself.

export interface ZerothDocument {
  id: string;
  title: string;
  text: string;
  /** What it says without the changes nobody has accepted yet, when it has some. */
  acceptedText?: string;
  /** What it said when it was last read. */
  previousText?: string;
  updatedAt: string;
}

export interface ZerothRun {
  id: string;
  status: "queued" | "running" | "completed" | "failed";
  progress: { stage: "dream" | "lint" | "check"; done: number; total: number } | null;
  error: string | null;
  result: { dream: { failed: { docId: string; error: string }[] }; check: ZerothCheck | null } | null;
}

/** One side of a disagreement: its exact words, and what they should say if the other side stands. */
export interface ZerothSide {
  docId: string;
  title: string;
  role: "side" | "outdated" | "cause";
  anchor: { exact: string };
  correction?: string;
}

export interface ZerothDisagreement {
  /** The same two passages always have the same id. */
  id: string;
  kind: "conflict" | "outdated";
  how: string;
  /** Always two, in different documents. */
  sides: ZerothSide[];
}

/** Every place two documents disagree. What a document that was not checked (`failed`, `waiting`) disagrees with is not in it. */
export interface ZerothCheck {
  disagreements: ZerothDisagreement[];
  failed: { docId: string; error: string }[];
  waiting: string[];
}

export type ZerothPage =
  | { id: string; status: "live"; slug: string; title: string; body: string }
  | { id: string; status: "merged" | "deleted"; slug: string; title: string; mergedInto: string | null };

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

async function call<T>(method: string, path: string, body?: object): Promise<T> {
  if (!zerothConfigured()) throw new Error("ZEROTH_URL and ZEROTH_API_KEY are not set");
  const res = await fetchWithTimeout(`${process.env.ZEROTH_URL!.replace(/\/$/, "")}/v1/projects${path}`, {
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
  createProject: (name: string) => call<{ id: string }>("POST", "", { name }),
  deleteProject: (project: string) => call<void>("DELETE", `/${project}`),
  /** `forget`: documents to leave no trace of in the pages. */
  startRun: (project: string, documents: ZerothDocument[], forget: string[]) => call<ZerothRun>("POST", `/${project}/runs`, { documents, forget, check: true }),
  run: (project: string, id: string) => call<ZerothRun>("GET", `/${project}/runs/${id}`),
  pages: async (project: string) => (await call<{ pages: ZerothPage[] }>("GET", `/${project}/pages`)).pages,
  editPage: (project: string, id: string, edit: { title: string; body: string }) => call<ZerothPage>("PATCH", `/${project}/pages/${id}`, edit),
  deletePage: (project: string, id: string) => call<void>("DELETE", `/${project}/pages/${id}`),
};
