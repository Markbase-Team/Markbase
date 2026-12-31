import { defineFunnelEvents } from "@markbase/shared/analytics/funnel/events";
import { defineFunnel } from "@markbase/shared/analytics/funnel/funnels";

// The documents feature's funnel events, and the funnels it owns. Each event
// is the action; where it happened (web, desktop) is its source.

export const docsFunnel = defineFunnelEvents("docs", [
  /** The "Connect an agent" modal opened after a first vault. */
  "connect_modal.show",
  /** A person pressed one of its agent buttons. props.agent names which. */
  "connect_modal.click",
  /** They pressed Later: not now, but the way to connect is still in the page. */
  "connect_modal.later",
  /** An agent on this Mac is signed in and can chat in the sidebar. props.agent names which. */
  "local_agent.connect",
  /** A new account's tour of its first document came up (ui/onboarding-tour.tsx). */
  "tour.start",
  /** It pointed at a step's control. props.step names the step. */
  "tour.step",
  /** They pressed Skip tour. props.step is where. */
  "tour.skip",
  /** They used the last step's control. */
  "tour.finish",
  /** The first screen came up: what are you working on? (ui/first-ask.tsx) */
  "first_ask.show",
  /** They asked, and an agent is writing. props.agent names which. */
  "first_ask.send",
  /** They pressed Start with an empty page instead. */
  "first_ask.empty_page",
  /** The document it wrote opened by itself. */
  "first_document.open",
  /** They asked for one of the changes offered next. */
  "first_ask.change",
]);

/** An agent of theirs works with Markbase: over MCP, on this Mac, or by the desktop app or the CLI signing in. */
const CONNECTED = [
  { event: "agent.connect" },
  { event: "local_agent.connect" },
  { event: "account.sign_in", source: ["desktop", "cli"] },
] as const;

/** Does seeing what an agent does lead to connecting one? Where in the tour people stop, step by step. */
export const tourFunnel = defineFunnel({
  id: "onboarding_tour",
  title: "Tour to a connected agent",
  subject: "account",
  windowDays: 1,
  steps: [
    { id: "started", label: "Saw the tour", signals: [{ event: "tour.start" }] },
    { id: "accepted", label: "Accepted an agent's change", signals: [{ event: "tour.step", where: { step: "outdated" } }] },
    { id: "conflict", label: "Reached the conflict", signals: [{ event: "tour.step", where: { step: "conflict" } }] },
    { id: "menu", label: "Reached the menu", signals: [{ event: "tour.step", where: { step: "menu" } }] },
    { id: "finished", label: "Finished the tour", signals: [{ event: "tour.finish" }] },
    { id: "clicked", label: "Pressed an agent", signals: [{ event: "connect_modal.click" }] },
    {
      id: "connected",
      label: "Connected it",
      signals: CONNECTED,
    },
  ],
});

/** Does the first screen lead to a document an agent wrote, and a change to it? */
export const firstAskFunnel = defineFunnel({
  id: "first_ask",
  title: "First screen to a document by an agent",
  subject: "account",
  windowDays: 1,
  steps: [
    { id: "shown", label: "Saw the first screen", signals: [{ event: "first_ask.show" }] },
    { id: "asked", label: "Asked an agent", signals: [{ event: "first_ask.send" }] },
    { id: "opened", label: "Its document opened", signals: [{ event: "first_document.open" }] },
    { id: "changed", label: "Asked for a change", signals: [{ event: "first_ask.change" }] },
  ],
});

/** Of those who skip the tour, who connects an agent anyway? Beside tourFunnel, where a skip looks like leaving. */
export const tourSkippedFunnel = defineFunnel({
  id: "onboarding_tour_skipped",
  title: "Skipped tour to a connected agent",
  subject: "account",
  windowDays: 1,
  steps: [
    { id: "started", label: "Saw the tour", signals: [{ event: "tour.start" }] },
    { id: "skipped", label: "Skipped it", signals: [{ event: "tour.skip" }] },
    { id: "clicked", label: "Pressed an agent", signals: [{ event: "connect_modal.click" }] },
    { id: "connected", label: "Connected it", signals: CONNECTED },
  ],
});

/** Does the connect modal lead to a connection, the same day? */
export const connectModalFunnel = defineFunnel({
  id: "connect_modal",
  title: "Connect modal to a connected agent",
  subject: "account",
  windowDays: 1,
  steps: [
    { id: "shown", label: "Saw the connect modal", signals: [{ event: "connect_modal.show" }] },
    { id: "clicked", label: "Pressed an agent", signals: [{ event: "connect_modal.click" }] },
    {
      id: "connected",
      label: "Connected it",
      signals: CONNECTED,
    },
  ],
});
