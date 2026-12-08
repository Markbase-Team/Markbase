"use client";

import type { ComponentType } from "react";
import { Activity, ChartColumn, Clock, Flag, MessageSquare, PanelRightClose } from "lucide-react";
import { cn } from "@markbase/ui/utils";
import type { PanelTab } from "./panel-tabs";

// The panel's tab bar in the workspace's top strip, right of the document
// tabs. Clicking a tab opens the right panel to it; clicking the active one
// again closes the panel. Flags, Timeline, Analytics, Comments and History always
// show; the agent's own control comes in through `agent` (the workspace's
// menu, which needs a vault).

export const PANEL_TAB_ICONS: { id: Exclude<PanelTab, "claude">; label: string; Icon: ComponentType<{ className?: string }> }[] = [
  { id: "flags", label: "Flags", Icon: Flag },
  { id: "timeline", label: "Timeline", Icon: Activity },
  { id: "analytics", label: "Analytics", Icon: ChartColumn },
  { id: "comments", label: "Comments", Icon: MessageSquare },
  { id: "history", label: "History", Icon: Clock },
];

export function PanelTabBar({
  panelTab,
  panelOpen,
  overlay,
  onPanelTabChange,
  onPanelOpenChange,
  agent,
}: {
  panelTab: PanelTab;
  panelOpen: boolean;
  /** The panel lays over the document: it has no left edge for the bar to match. */
  overlay: boolean;
  onPanelTabChange: (tab: PanelTab) => void;
  onPanelOpenChange: (open: boolean) => void;
  /** The control that stands for the agent panel, drawn after the tabs. */
  agent?: React.ReactNode;
}) {
  const tab = (id: PanelTab, label: string, Icon: ComponentType<{ className?: string }>) => (
    <button
      key={id}
      type="button"
      onClick={() => {
        if (panelOpen && panelTab === id) onPanelOpenChange(false);
        else {
          onPanelTabChange(id);
          onPanelOpenChange(true);
        }
      }}
      aria-label={label}
      title={label}
      className={cn(
        "rounded-md p-1.5 transition-colors",
        panelOpen && panelTab === id
          ? "bg-muted text-foreground"
          : "text-muted-foreground hover:bg-muted hover:text-foreground"
      )}
    >
      <Icon className="size-4" />
    </button>
  );
  // When the panel is open beside the document the bar becomes the panel
  // column's header: exactly panelWidth wide with a left border, so the split
  // lines up with the panel's border below and the tabs sit at its left
  // (aligned with the panel content). Closed, or with the panel over the
  // document (which has no border), it's the compact icon row pinned to the
  // strip's right edge: a line in the strip that nothing below continues is
  // worse than none.
  const beside = panelOpen && !overlay;
  return (
    <div
      className={cn("flex h-full items-center", beside ? "border-l border-border pl-4" : "justify-end")}
      style={beside ? { width: "var(--doc-panel-w, 320px)" } : undefined}
      data-testid="panel-tab-bar"
    >
      <div className="flex items-center gap-0.5">
        {PANEL_TAB_ICONS.map(({ id, label, Icon }) => tab(id, label, Icon))}
        {agent}
      </div>
      {/* When the panel is expanded, a right-aligned shrink button collapses it. */}
      {panelOpen && (
        <>
          <div className="flex-1" />
          <button
            type="button"
            onClick={() => onPanelOpenChange(false)}
            aria-label="Collapse panel"
            title="Collapse panel"
            className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <PanelRightClose className="size-4" />
          </button>
        </>
      )}
    </div>
  );
}
