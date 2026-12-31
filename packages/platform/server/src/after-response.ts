// Work that goes on once the response has ended, or the person has closed the
// page. On a host that stops a function when its response is done, only the
// shell can ask it to wait: it says how when it starts
// (apps/web/src/instrumentation.ts), and until it has, the work just runs.

type Run = (work: () => Promise<void>) => void;

// On globalThis for the reason the endpoint observers are
// (@markbase/shared/endpoint): the start-up hook and the route handlers can
// each have their own copy of this module.
const RUN = Symbol.for("markbase.after-response");
const globals = globalThis as typeof globalThis & { [RUN]?: Run };

export function setAfterResponse(run: Run | undefined): void {
  globals[RUN] = run;
}

/** Keep the server up for `work`, which begins at once. It must handle its own failures. */
export function keepGoing(work: Promise<void>): void {
  globals[RUN]?.(() => work);
}
