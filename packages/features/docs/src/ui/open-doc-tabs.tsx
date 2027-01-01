"use client";

import { ArrowLeft, ArrowRight, PanelLeftOpen, Pin, PinOff } from "lucide-react";
import { DropdownMenuItem, DropdownMenuSeparator } from "@markbase/ui/dropdown-menu";
import { MenuButtonRoom } from "@markbase/ui/app-rail";
import { cn } from "@markbase/ui/utils";
import { NewTabButton, TAB_ROW, TabRow, TabStrip, noDragOn, type StripTab } from "./tab-strip";

/**
 * The tab strip across the top of the workspace, styled like a browser: the
 * active tab lifts to the content colour with rounded top corners and no bottom
 * seam, so it visually MERGES into the document below; inactive tabs stay
 * recessed in the strip.
 *
 * Tabs are workspaces (see @markbase/docs/workspace-tabs): each shows the
 * document it's currently on, and Back/Forward step through its history. `+`
 * opens a blank tab; right-click a tab to pin it or close others. Per-device
 * only — the tabs are persisted to localStorage (see DocsShell).
 */
export function OpenDocTabs({
  tabs,
  activeTabId,
  onSelect,
  onClose,
  onCloseOthers,
  onCloseAll,
  onPin,
  onNewTab,
  canBack,
  canForward,
  onBack,
  onForward,
  sidebarCollapsed = false,
  onExpandSidebar,
  isDesktop = false,
  rightSlot,
}: {
  tabs: StripTab[];
  activeTabId: string | null;
  onSelect: (tabId: string) => void;
  onClose: (tabId: string) => void;
  onCloseOthers: (tabId: string) => void;
  onCloseAll: () => void;
  onPin: (tabId: string, pinned: boolean) => void;
  onNewTab: () => void;
  /** Whether the active tab has somewhere to go Back / Forward to. */
  canBack: boolean;
  canForward: boolean;
  onBack: () => void;
  onForward: () => void;
  /** When the sidebar is collapsed on desktop, the (wider) header overhangs into
   *  the workspace to clear the traffic lights; reserve that width so the first
   *  tab starts after it. On web the collapsed header fits within the rail. */
  sidebarCollapsed?: boolean;
  /** Reopen the file sidebar. Absent where there is no sidebar to reopen. */
  onExpandSidebar?: () => void;
  isDesktop?: boolean;
  /** The active doc's chrome (Share / Publish / Download / panel toggle), pinned
   *  to the right of this strip so the whole top row is one "right header". The
   *  workspace portals its buttons in here — this is just the mount point. */
  rightSlot?: React.ReactNode;
}) {
  const noDrag = noDragOn(isDesktop);
  const navButton =
    "rounded-md p-1.5 text-muted-foreground/80 transition hover:bg-sidebar-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-30";
  // h-11 matches the DocsHeader height so both bottom lines align horizontally.
  return (
    <TabStrip isDesktop={isDesktop}>
      <div className={TAB_ROW}>
        {/* With the sidebar collapsed this strip is the leftmost thing in the
            window, so on desktop it is what has to leave room for the macOS
            traffic lights — the sidebar's header, which reserves it otherwise,
            is not rendered then. Same width DocsHeader reserves, from the same
            variable the shell sets. */}
        {isDesktop && sidebarCollapsed && (
          <div className="w-[var(--traffic-light-inset,76px)] shrink-0" aria-hidden />
        )}
        {/* And on a phone, for the menu button, for the same reason. */}
        {sidebarCollapsed && <MenuButtonRoom />}
        {/* The way back to the file tree once the sidebar is collapsed — the
            sidebar's own header, and its collapse toggle, go with the column. */}
        {sidebarCollapsed && onExpandSidebar && (
          <button
            type="button"
            onClick={onExpandSidebar}
            aria-label="Show documents"
            title="Show documents (⌘\)"
            className={cn("mb-1.5 shrink-0 self-center", navButton, noDrag)}
          >
            <PanelLeftOpen className="size-4" strokeWidth={1.5} />
          </button>
        )}
        {/* Back / Forward through the active tab's history. */}
        <div className={cn("mb-1.5 flex shrink-0 items-center self-center", noDrag)}>
          <button
            type="button"
            onClick={onBack}
            disabled={!canBack}
            aria-label="Back"
            title="Back"
            className={navButton}
          >
            <ArrowLeft className="size-4" strokeWidth={1.5} />
          </button>
          <button
            type="button"
            onClick={onForward}
            disabled={!canForward}
            aria-label="Forward"
            title="Forward"
            className={navButton}
          >
            <ArrowRight className="size-4" strokeWidth={1.5} />
          </button>
        </div>
        <TabRow
          tabs={tabs}
          activeTabId={activeTabId}
          onSelect={onSelect}
          onClose={onClose}
          onUnpin={(tabId) => onPin(tabId, false)}
          isDesktop={isDesktop}
          menu={(t) => (
            <>
              <DropdownMenuItem onSelect={() => onPin(t.tabId, !t.pinned)}>
                {t.pinned ? <PinOff className="size-4" /> : <Pin className="size-4" />}
                {t.pinned ? "Unpin" : "Pin"}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => onClose(t.tabId)}>Close</DropdownMenuItem>
              <DropdownMenuItem disabled={tabs.length < 2} onSelect={() => onCloseOthers(t.tabId)}>
                Close others
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onCloseAll}>Close all</DropdownMenuItem>
            </>
          )}
        />
        <NewTabButton onClick={onNewTab} isDesktop={isDesktop} />
      </div>
      {/* Right header: the panel's tab bar, pinned outside the scroll area so it
          never scrolls away with the tabs. pr-4 matches the doc grid's px-4 so an
          open panel-width tab region lines its split up with the panel column. */}
      <div className={cn("relative z-10 flex shrink-0 items-stretch pr-4", noDrag)}>
        {rightSlot}
      </div>
    </TabStrip>
  );
}
