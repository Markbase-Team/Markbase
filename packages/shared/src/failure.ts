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
// that does not exist, a name that is too long) is the handler's to answer in
// its own words with the status it means; `expected` below is how it says so
// in the same catch. Everything else lands here.

import { schemaBehindLogLine } from "./schema-behind";

/**
 * How a failure is told apart, in the answer's `code`. The first three a
 * handler may say about its own catch: `upstream` when a service this
 * instance calls (Gmail, a model, storage) did not answer, `busy` when the
 * caller may retry at once (a save that lost a race), `unexpected` otherwise.
 * `schema_behind` is recognised, never said: the database is behind the build.
 */
export type FailureCode = "unexpected" | "upstream" | "busy" | "schema_behind";
export type FailureKind = Exclude<FailureCode, "schema_behind">;

/** A failure, once recognised: which, and what the log is told. */
export interface Failure {
  code: FailureCode;
  /** What was thrown, in its own words. For the log alone. */
  detail: string;
}

const OPERATOR = "Its operator has the details in the server log. Try again later.";
export const UNEXPECTED_ANSWER = `Something went wrong on this Markbase instance. ${OPERATOR}`;
export const UPSTREAM_ANSWER = `A service this Markbase instance depends on did not answer. ${OPERATOR}`;
export const BUSY_ANSWER = "This Markbase instance could not finish that just now. Try again in a moment.";
export const SCHEMA_BEHIND_ANSWER = `This Markbase instance's database does not match the code it is running. ${OPERATOR}`;

/** What each code means to the caller: the status, and the sentence. */
const ANSWERS: { [code in FailureCode]: { status: number; answer: string } } = {
  unexpected: { status: 500, answer: UNEXPECTED_ANSWER },
  upstream: { status: 502, answer: UPSTREAM_ANSWER },
  busy: { status: 503, answer: BUSY_ANSWER },
  schema_behind: { status: 500, answer: SCHEMA_BEHIND_ANSWER },
};

/** What was thrown, as the words the log gets. */
export function thrownMessage(thrown: {} | null | undefined): string {
  if (thrown instanceof Error) return thrown.message;
  if (typeof thrown === "object" && thrown !== null && "message" in thrown && typeof thrown.message === "string") {
    return thrown.message;
  }
  return String(thrown);
}

/**
 * Where a failure goes besides the log, when the instance has somewhere: the
 * error tracker the web app wires up at startup (apps/web/src/instrumentation.ts,
 * from SENTRY_DSN). Told after the log line, with the failure as recognised.
 */
export type FailureReporter = (where: string, thrown: {} | null | undefined, failure: Failure) => void | Promise<void>;

let reporter: FailureReporter | null = null;

/** The reporter every failure is told to from now on; null for the log alone. */
export function setFailureReporter(report: FailureReporter | null): void {
  reporter = report;
}

// Never awaited: the caller's answer does not wait for the tracker. A reporter
// that fails is itself logged, and nothing more: reporting a failure must not
// add one.
function report(where: string, thrown: {} | null | undefined, failure: Failure): void {
  if (reporter === null) return;
  const failed = (e: {} | null | undefined) => console.error(`[failure reporter] ${thrownMessage(e)}`, e);
  try {
    Promise.resolve(reporter(where, thrown, failure)).catch(failed);
  } catch (e) {
    failed(e);
  }
}

/**
 * Recognise a failure and log it: `[where] <detail>` and the thrown value to
 * `console.error`, where the operator reads them, and to the reporter when
 * there is one. `where` names the handler, as the log is searched by.
 */
export function logFailure(where: string, thrown: {} | null | undefined, kind: FailureKind = "unexpected"): Failure {
  const behind = schemaBehindLogLine(thrown);
  const failure: Failure = behind
    ? { code: "schema_behind", detail: behind }
    : { code: kind, detail: thrownMessage(thrown) || "no detail given" };
  console.error(`[${where}] ${failure.detail}`, thrown);
  report(where, thrown, failure);
  return failure;
}

/** The caller's side of a failure: the status, and a body with the sentence and the code, nothing of the detail. */
export function failureAnswer(failure: Failure): { status: number; body: { error: string; code: FailureCode } } {
  const { status, answer } = ANSWERS[failure.code];
  return { status, body: { error: answer, code: failure.code } };
}

export interface AnswerFailureOptions {
  kind?: FailureKind;
  /** Headers the answer must carry anyway (a route that answers with CORS). */
  headers?: { [name: string]: string };
  /**
   * The failure this handler planned for: when what was thrown says this, it
   * is the caller's, answered in its own words with this status, and the log
   * is not told.
   */
  expected?: { matching: RegExp; status: number };
}

/**
 * The catch at the end of a handler: an expected failure in its own words,
 * anything else logged for the operator and answered to the caller with the
 * shared sentence, its code and its status.
 */
export function answerFailure(where: string, thrown: {} | null | undefined, options: AnswerFailureOptions = {}): Response {
  const { kind, headers, expected } = options;
  const message = thrownMessage(thrown);
  if (expected?.matching.test(message)) return Response.json({ error: message }, { status: expected.status, headers });
  const { status, body } = failureAnswer(logFailure(where, thrown, kind));
  return Response.json(body, { status, headers });
}
