// The tabs of the right-hand panel beside a document, in the order the bar
// shows them. One definition: the workspace's top strip, the document view's
// own bar, the guest page and the desktop's file window all read it.
//
// "claude" is the hosted agent panel; it is offered only where there is a
// vault to run an agent in.
export const PANEL_TABS = ["timeline", "analytics", "comments", "history", "claude"] as const;
export type PanelTab = (typeof PANEL_TABS)[number];
