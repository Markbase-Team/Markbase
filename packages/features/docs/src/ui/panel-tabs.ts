// The tabs of a document's own panel, beside its text. One definition: the
// workspace's top strip, the document view's own bar, the guest page and the
// desktop's file window all read it.
//
// "timeline" is the document's history too: every change to the text, each
// opening its version, beside the checks and linked events.
//
// "live" is who is writing in the document right now (live-panel.tsx).
// The agents are not one of them: they have a panel of their own, right of every
// document (DocsWorkspace).
export type PanelTab = "timeline" | "analytics" | "comments" | "live";
