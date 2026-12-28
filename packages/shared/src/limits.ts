import { DEFAULT_APP_URL } from "./instance";

// The free limits: what an account on the hosted Markbase may hold and how
// fast a key may call, and every sentence said about them.
//
// The server decides (packages/features/docs/src/server/free-limits.ts for what
// an account holds, @markbase/server/limits for a key's requests) and answers a
// refusal in the shape below. The web app, the desktop app, the CLI, the MCP
// server and the folder sync show that answer: none of them has a number or a
// sentence of its own.
//
// A limit stops only what is new. What an account already holds stays readable,
// editable, exportable and deletable, over a limit or not.
//
// A self-hosted instance has none of them, and the `higher-limits` flag lifts
// them for one account.

/** To change a limit, change it here. */
export const FREE_LIMITS = {
  /** Documents an account holds in the vaults it owns, without the trash and the pages its dreams write. */
  documents: 200,
  /** Characters of text in one document. Characters and not bytes, so that Chinese gets as much room as English. */
  documentCharacters: 100_000,
  /** Bytes of images and files in the vaults an account owns. */
  storageBytes: 500 * 1024 * 1024,
  /** Bytes in one image or file. */
  fileBytes: 10 * 1024 * 1024,
  /** Requests one API key makes in a minute. */
  requestsPerMinute: 180,
  /** The same for the keys of Markbase's own apps: syncing a folder opens every document in it. */
  appRequestsPerMinute: 1_200,
} as const;

/** From this share of a total on, whoever adds to it is told how much is left. */
const NEARLY = 0.8;

/** Where a person asks for more. */
export const LIMITS_CONTACT = "hello@markbase.so";

/** The website's page with the plans (./pricing). */
export const PRICING_PAGE = "/pricing";
/** Its full address, for a message read outside the website. The limits hold only on the hosted Markbase, so it is always this one. */
export const PRICING_URL = `${DEFAULT_APP_URL}${PRICING_PAGE}`;

export type LimitKind = "documents" | "document_size" | "storage" | "file_size" | "requests";

/** A refusal, as the API answers it. */
export interface LimitRefusal {
  /** A sentence for whoever reads it, a person or their agent. */
  error: string;
  code: "limit";
  limit: LimitKind;
}

/** 409: the account is full. 413: this one thing is too big. 429: too many at once. */
export const LIMIT_STATUS: { [kind in LimitKind]: number } = {
  documents: 409,
  storage: 409,
  document_size: 413,
  file_size: 413,
  requests: 429,
};

const count = (n: number): string => n.toLocaleString("en-US");
const megabytes = (bytes: number): string => `${count(Math.ceil(bytes / (1024 * 1024)))} MB`;
/** Rounded down: 499.6 MB of 500 is not "500 of 500". */
const megabytesUsed = (bytes: number): string => `${count(Math.floor(bytes / (1024 * 1024)))} MB`;
const refusal = (limit: LimitKind, error: string): LimitRefusal => ({ error, code: "limit", limit });

const ASK = `ask us for more at ${LIMITS_CONTACT}`;
/** For documents there is a plan with more of them. */
const PLANS = `see our plans at ${PRICING_URL}`;
/** Whose limit it is: the vault's owner's, who in a team's vault may be someone else. */
const holder = (own: boolean) => (own ? { has: "You have", whose: "your" } : { has: "This vault's owner has", whose: "their" });

export function documentsRefusal(held: number, own = true): LimitRefusal {
  const { has } = holder(own);
  return refusal("documents", `${has} ${count(held)} documents, and the limit is ${count(FREE_LIMITS.documents)}. To add more, move some to the trash or ${PLANS}. Everything already there keeps working.`);
}

export function storageRefusal(held: number, own = true): LimitRefusal {
  const { whose } = holder(own);
  return refusal(
    "storage",
    `There's no room for this file: ${megabytesUsed(held)} of ${whose} ${megabytes(FREE_LIMITS.storageBytes)} for images and files is used. Upload a smaller one or ${ASK}. Everything already there keeps working.`
  );
}

export function documentSizeRefusal(characters: number): LimitRefusal {
  return refusal("document_size", `The document would be ${count(characters)} characters long. One document can hold up to ${count(FREE_LIMITS.documentCharacters)}. Split it into smaller ones.`);
}

export function fileSizeRefusal(file: { name: string; bytes: number }): LimitRefusal {
  return refusal("file_size", `${file.name} is ${megabytes(file.bytes)}. One file can be up to ${megabytes(FREE_LIMITS.fileBytes)}.`);
}

export function requestsRefusal(perMinute: number, retryAfterSeconds: number): LimitRefusal {
  return refusal("requests", `This API key has made ${count(perMinute)} requests in a minute, which is the limit. Try again in ${retryAfterSeconds} ${retryAfterSeconds === 1 ? "second" : "seconds"}.`);
}

/** The warning at 80% of the documents, for the answer to the one just made. Null below that. */
export function documentsNotice(held: number, own = true): string | null {
  if (held < FREE_LIMITS.documents * NEARLY) return null;
  return `${holder(own).has} ${count(held)} of ${count(FREE_LIMITS.documents)} documents. To go past that, ${PLANS}.`;
}

/** The same for images and files. */
export function storageNotice(held: number, own = true): string | null {
  if (held < FREE_LIMITS.storageBytes * NEARLY) return null;
  return `${holder(own).has} used ${megabytesUsed(held)} of ${megabytes(FREE_LIMITS.storageBytes)} for images and files. To go past that, ${ASK}.`;
}

/** The refusal in an API answer's body, or null when it says something else. */
export function limitRefusalIn(body: Partial<LimitRefusal> | null | undefined): LimitRefusal | null {
  if (body?.code !== "limit" || typeof body.error !== "string" || !body.limit || !(body.limit in LIMIT_STATUS)) return null;
  return { error: body.error, code: "limit", limit: body.limit };
}

/** A limit was reached. Thrown where it is found; the endpoint answers it. */
export class LimitReached extends Error {
  constructor(readonly refusal: LimitRefusal) {
    super(refusal.error);
    this.name = "LimitReached";
  }
}
