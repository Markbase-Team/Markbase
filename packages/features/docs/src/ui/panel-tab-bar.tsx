"use client";

import type { ComponentType } from "react";
import { Activity, ChartColumn, MessageSquare, Radio } from "lucide-react";
import { cn } from "@markbase/ui/utils";
import type { PanelTab } from "./panel-tabs";

// The buttons of the document's own panel, in the workspace's top strip at the
// end of the document tabs. Clicking one opens the panel to it; clicking the
// one that is open closes the panel.

export const PANEL_TAB_ICONS: { id: PanelTab; label: string; Icon: ComponentType<{ className?: string }> }[] = [
  { id: "timeline", label: "Timeline", Icon: Activity },
  { id: "analytics", label: "Analytics", Icon: ChartColumn },
  { id: "comments", label: "Comments", Icon: MessageSquare },
  { id: "live", label: "Live", Icon: Radio },
];

export function PanelTabBar({
  panelTab,
  panelOpen,
  onPanelTabChange,
  onPanelOpenChange,
}: {
  panelTab: PanelTab;
  panelOpen: boolean;
  onPanelTabChange: (tab: PanelTab) => void;
  onPanelOpenChange: (open: boolean) => void;
}) {
  return (
    <div className="flex h-full items-center gap-0.5" data-testid="panel-tab-bar">
      {PANEL_TAB_ICONS.map(({ id, label, Icon }) => {
        const active = panelOpen && panelTab === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => {
              if (active) return onPanelOpenChange(false);
              onPanelTabChange(id);
              onPanelOpenChange(true);
            }}
            aria-label={label}
            title={label}
            className={cn(
              "rounded-md p-1.5 transition-colors",
              active ? "bg-sidebar-accent text-foreground" : "text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
            )}
          >
            <Icon className="size-4" />
          </button>
        );
      })}
    </div>
  );
}
