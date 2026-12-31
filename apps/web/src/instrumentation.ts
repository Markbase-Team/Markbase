import { DEFAULT_APP_URL, joinLink } from "@markbase/shared/instance";

// Runs once when the server starts (Next's instrumentation hook).
//
// A fresh self-hosted instance has nobody on it to share its invite link, and
// the join page offers no sign-up without one. So the first link is printed
// here, the way Jenkins prints its first password: `docker compose logs web`
// (SELF-HOSTING.md, section 3). Not on the hosted app, whose sign-up is open.
//
// Tried more than once: an instance usually starts right after its database
// — `docker compose up` on a machine that just ran the migrations, a stack
// whose PostgREST is still reloading its schema cache — and a link that was
// "not available yet" at second one is available at second ten. Giving up
// at the first failure left the log without a link at all.
const ATTEMPTS = 10;
const RETRY_MS = 3000;

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // Before anything that may return early: every instance records, hosted or
  // not. Imported here for the same reason as the invite below.
  const { startUserAnalytics } = await import("@/lib/user-analytics");
  startUserAnalytics();
  const { startSyncNudges } = await import("@/lib/sync-nudges");
  startSyncNudges();
  // Every failure a handler did not plan for (@markbase/shared/failure) goes
  // to the error tracker as well as the log, once SENTRY_DSN names one. Unset,
  // the log is all there is, as before.
  const { setFailureReporter } = await import("@markbase/shared/failure");
  const { sentryReporter } = await import("@/lib/sentry");
  setFailureReporter(sentryReporter(process.env.SENTRY_DSN));
  // What goes on once its response has ended, such as an answer whose reader closed the page.
  const { setAfterResponse } = await import("@markbase/server/after-response");
  const { afterResponse } = await import("@/lib/after-response");
  setAfterResponse(afterResponse);
  const url = process.env.APP_URL?.replace(/\/+$/, "") ?? `http://localhost:${process.env.PORT ?? 3000}`;
  if (url === DEFAULT_APP_URL) return;
  // Imported here, not at the top: the module brings in the Supabase client,
  // which must not load in the edge runtime's copy of this file.
  const { inviteCode } = await import("@/lib/invite");
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const printed = await inviteCode().then(
      (code) => {
        console.log(`Invite link: ${joinLink(url, code)}`);
        return true;
      },
      (e: Error) => {
        const last = attempt === ATTEMPTS;
        console.log(
          `Invite link: not available yet (${e.message})${last ? "" : ` — trying again in ${RETRY_MS / 1000}s`}`
        );
        return false;
      }
    );
    if (printed) return;
    if (attempt < ATTEMPTS) await new Promise((r) => setTimeout(r, RETRY_MS));
  }
}

// What Next catches itself: a page that threw while rendering, a route that
// threw past its own catch. Logged and reported like a handler's failure,
// named by where it happened, so the tracker sees it and the log reads the
// same as for a handler (`[where] <what was thrown>`). The parameters are the
// ones Next's `onRequestError` passes (its docs: the error is always an Error,
// with a `digest`), as far as this reads them.
export async function onRequestError(
  error: Error & { digest?: string },
  request: { path: string; method: string },
  context: { routeType: "render" | "route" | "action" | "proxy" }
): Promise<void> {
  const { logFailure } = await import("@markbase/shared/failure");
  logFailure(`${context.routeType} ${request.method} ${request.path}`, error);
}
