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
  /** A new account's tour of its first document came up (ui/onboarding-tour.tsx). */
  "tour.start",
  /** It pointed at a step's control. props.step names the step. */
  "tour.step",
  /** They pressed Skip tour. props.step is where. */
  "tour.skip",
  /** They used the last step's control. */
  "tour.finish",
]);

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
      signals: [{ event: "agent.connect" }, { event: "account.sign_in", source: ["desktop", "cli"] }],
    },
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
      signals: [{ event: "agent.connect" }, { event: "account.sign_in", source: ["desktop", "cli"] }],
    },
  ],
});
