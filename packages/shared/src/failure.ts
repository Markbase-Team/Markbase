// What a caller is told when a handler fails in a way it did not plan for,
// and what the server's log gets instead.
//
// Two readers, two sentences. The log gets the detail: where it happened,
// what was thrown, and for a database behind the build the step that mends it
// (see ./schema-behind). The caller gets a sentence that says it was the
// server, not them, and a code to tell the failure apart, and nothing else.
// The caller is this instance's user (a person in Claude, a daemon, a
// browser), not the person who runs it, and an error's text is written for
// the second: a Postgres message names a column, a Gmail error carries an
// account's id, a stack names a file. None of that is theirs to see, and none
// of it tells them what to do.
//
// A failure a handler does plan for (a quote that no longer matches, a version
// that does not exist, a name that is too long) is not this: the handler
// answers it in its own words with the status it means. This is for the catch
// at the end, where every other error lands.

import { SCHEMA_BEHIND_ANSWER, SCHEMA_BEHIND_CODE, isDbError, schemaBehindLogLine } from "./schema-behind";

/**
 * Which kind of failure the catch is for, when the handler knows. `upstream`:
 * a service this instance calls (Gmail, a model, storage) did not answer.
 * `busy`: work the caller may retry at once (a save that lost a race).
 * `unexpected`: everything else, and the default.
 */
export type FailureKind = "unexpected" | "upstream" | "busy";

/** How a failure is told apart, in the answer's `code`. */
export type FailureCode = FailureKind | typeof SCHEMA_BEHIND_CODE;

export interface Failure {
  code: FailureCode;
  status: number;
  /** For the server's log: what was thrown, in its own words. */
  detail: string;
  /** For the caller: that it was the server, and whether to try again. */
  answer: string;
}

const OPERATOR = "Its operator has the details in the server log. Try again later.";
export const UNEXPECTED_ANSWER = `Something went wrong on this Markbase instance. ${OPERATOR}`;
export const UPSTREAM_ANSWER = `A service this Markbase instance depends on did not answer. ${OPERATOR}`;
export const BUSY_ANSWER = "This Markbase instance could not finish that just now. Try again in a moment.";

const BY_KIND: { [kind in FailureKind]: { status: number; answer: string } } = {
  unexpected: { status: 500, answer: UNEXPECTED_ANSWER },
  upstream: { status: 502, answer: UPSTREAM_ANSWER },
  busy: { status: 503, answer: BUSY_ANSWER },
};

/** What was thrown, as the words the log gets. */
export function thrownMessage(thrown: {} | null | undefined): string {
  if (thrown instanceof Error) return thrown.message;
  if (typeof thrown === "object" && thrown !== null && "message" in thrown && typeof thrown.message === "string") {
    return thrown.message;
  }
  return String(thrown);
}

/** What a thrown value is, for both readers. */
export function failureOf(thrown: {} | null | undefined, kind: FailureKind = "unexpected"): Failure {
  const behind = typeof thrown === "object" && isDbError(thrown) ? schemaBehindLogLine(thrown) : null;
  if (behind) return { code: SCHEMA_BEHIND_CODE, status: 500, detail: behind, answer: SCHEMA_BEHIND_ANSWER };
  const { status, answer } = BY_KIND[kind];
  return { code: kind, status, detail: thrownMessage(thrown) || "no detail given", answer };
}

/** The answer's body: the sentence and the code, and nothing of the detail. */
export function failureBody(failure: Failure): { error: string; code: FailureCode } {
  return { error: failure.answer, code: failure.code };
}

/** How the log line reads: where it happened, then what was thrown. */
export function failureLogLine(where: string, failure: Failure): string {
  return `[${where}] ${failure.detail}`;
}

export interface AnswerFailureOptions {
  kind?: FailureKind;
  /** Headers the answer must carry anyway (a route that answers with CORS). */
  headers?: { [name: string]: string };
}

/**
 * Log a failure and answer it: the detail and the thrown value to
 * `console.error`, where the operator reads them, and the sentence with its
 * code to the caller. `where` names the handler, as the log is searched by.
 */
export function answerFailure(where: string, thrown: {} | null | undefined, options: AnswerFailureOptions = {}): Response {
  const failure = failureOf(thrown, options.kind);
  console.error(failureLogLine(where, failure), thrown);
  return Response.json(failureBody(failure), { status: failure.status, headers: options.headers });
}
