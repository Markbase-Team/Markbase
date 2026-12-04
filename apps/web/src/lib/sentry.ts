import { after } from "next/server";
import { thrownMessage, type Failure, type FailureReporter } from "@markbase/shared/failure";

// Failures to Sentry, without its SDK.
//
// Every error a handler did not plan for passes through one place
// (@markbase/shared/failure), which writes the log line and tells the reporter
// set here. On 2026-11-30 the log line was written nine hours before anyone
// read it (https://github.com/Markbase-Team/Markbase/pull/114): a tracker that
// mails is what was missing. Sentry's free plan does that, and its ingest API
// is one POST of an envelope (three lines of JSON) to a URL built from the
// DSN, so the SDK, its bundle and its build plugin stay out of the app. Set
// SENTRY_DSN and the reporter is on; unset, nothing here runs.

/** The two parts of a DSN an envelope needs: where to post, and the key that signs the post. */
export interface SentryTarget {
  envelopeUrl: string;
  publicKey: string;
}

/**
 * `https://<key>@<host>/<project>` to its envelope endpoint
 * `https://<host>/api/<project>/envelope/`. A self-hosted Sentry under a path
 * keeps the path. Null for anything that is not a DSN.
 */
export function parseDsn(dsn: string): SentryTarget | null {
  let url: URL;
  try {
    url = new URL(dsn);
  } catch {
    return null;
  }
  const parts = url.pathname.split("/").filter((part) => part !== "");
  const projectId = parts.pop();
  if (!/^https?:$/.test(url.protocol) || url.username === "" || projectId === undefined) return null;
  const prefix = parts.length === 0 ? "" : `/${parts.join("/")}`;
  return { envelopeUrl: `${url.protocol}//${url.host}${prefix}/api/${projectId}/envelope/`, publicKey: url.username };
}

/** What the event says about where it came from, the same for every event this process sends. */
export interface SentryOrigin {
  /** The commit the build was made from, when known (Vercel says). */
  release: string | null;
  /** `production` on the hosted app, `preview` on a Vercel preview, `self-hosted` elsewhere. */
  environment: string;
}

/** What this process is, as Sentry files events under it. */
export function sentryOrigin(env: { [name: string]: string | undefined }): SentryOrigin {
  return { release: env.VERCEL_GIT_COMMIT_SHA ?? null, environment: env.VERCEL_ENV ?? "self-hosted" };
}

/**
 * The envelope for one failure: its header, the item header, the event. One
 * line each, which is why the item header needs no length. The event is what
 * Sentry's issue page shows: the handler as logger and tag, the code as tag,
 * the exception's type and message, and the stack and the log's detail under
 * "additional data".
 */
export function envelopeFor(
  dsn: string,
  where: string,
  thrown: Parameters<FailureReporter>[1],
  failure: Failure,
  origin: SentryOrigin,
  at: Date,
  eventId: string
): string {
  const error = thrown instanceof Error ? thrown : null;
  const header = { event_id: eventId, sent_at: at.toISOString(), dsn };
  const event = {
    event_id: eventId,
    timestamp: at.toISOString(),
    platform: "node",
    level: "error",
    logger: where,
    environment: origin.environment,
    ...(origin.release === null ? {} : { release: origin.release }),
    tags: { where, code: failure.code },
    exception: { values: [{ type: error === null ? "Error" : error.name, value: thrownMessage(thrown) }] },
    extra: { detail: failure.detail, stack: error === null ? null : (error.stack ?? null) },
  };
  return `${JSON.stringify(header)}\n${JSON.stringify({ type: "event" })}\n${JSON.stringify(event)}\n`;
}

/** The POST, as a fake can stand in for it in tests. */
export type Post = (url: string, init: { method: "POST"; headers: { [name: string]: string }; body: string }) => Promise<{ ok: boolean; status: number }>;

const post: Post = (url, init) => fetch(url, init);

/**
 * Run `task` once the answer is on its way (Next's `after`, which on Vercel
 * keeps the function alive for it), or right away where there is no request
 * to be after: at startup, in a test.
 */
export function afterAnswer(task: () => Promise<void>): Promise<void> {
  try {
    after(task);
    return Promise.resolve();
  } catch {
    return task();
  }
}

/**
 * The reporter for `setFailureReporter`: one envelope per failure to the DSN's
 * project. Null when `dsn` is unset (the log is all there is) or not a DSN
 * (said once, in the log). Never throws and never rejects: an envelope that
 * does not arrive is a line in the log, not a second failure.
 */
export function sentryReporter(
  dsn: string | undefined,
  send: Post = post,
  origin: SentryOrigin = sentryOrigin(process.env),
  schedule: (task: () => Promise<void>) => Promise<void> = afterAnswer
): FailureReporter | null {
  if (dsn === undefined || dsn === "") return null;
  const target = parseDsn(dsn);
  if (target === null) {
    console.error("[sentry] SENTRY_DSN is not a DSN (https://<key>@<host>/<project>); failures stay in the log.");
    return null;
  }
  const headers = {
    "content-type": "application/x-sentry-envelope",
    "x-sentry-auth": `Sentry sentry_version=7, sentry_client=markbase-web/1, sentry_key=${target.publicKey}`,
  };
  return (where, thrown, failure) => {
    const body = envelopeFor(dsn, where, thrown, failure, origin, new Date(), crypto.randomUUID().replace(/-/g, ""));
    return schedule(() =>
      send(target.envelopeUrl, { method: "POST", headers, body }).then(
        (res) => {
          if (!res.ok) console.error(`[sentry] the envelope endpoint answered ${res.status}`);
        },
        (e: Error) => console.error(`[sentry] the envelope was not sent: ${thrownMessage(e)}`)
      )
    );
  };
}
