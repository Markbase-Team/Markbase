// The tabs of the right-hand panel beside a document. One definition: the
// workspace's top strip, the document view's own bar, the guest page and the
// desktop's file window all read it.
//
// "claude" is the hosted agent panel; it is offered only where there is a
// vault to run an agent in.
export type PanelTab = "timeline" | "analytics" | "comments" | "history" | "claude";
