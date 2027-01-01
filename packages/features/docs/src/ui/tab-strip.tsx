"use client";

import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Check, ChevronDown, Pin, Plus, X } from "lucide-react";
import { layoutTabs, tabCapacity } from "@markbase/shared/docs/workspace-tabs";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@markbase/ui/dropdown-menu";
import { cn } from "@markbase/ui/utils";

// How tabs look and behave, for the documents across the top (open-doc-tabs.tsx)
// and for the conversations in the agent panel (agent-tabs-panel.tsx).

/** One tab as the strip draws it. */
export type StripTab = {
  tabId: string;
  title: string;
  pinned: boolean;
  /** Before the title. */
  icon?: ReactNode;
  /** What it is called in full, where that is more than the title. */
  label?: string;
  /** It cannot be closed. */
  fixed?: boolean;
};

/** A tab at its narrowest (`min-w-[7.5rem]`) and the gap between tabs (`gap-1`),
 *  in px. Keep in step with those classes: the overflow maths runs on these. */
const MIN_TAB_PX = 120;
const TAB_GAP_PX = 4;

/** An interactive part of the strip, which on the desktop is also a drag region.
 *  Descendant SVGs too: an icon (close X, +) doesn't inherit the button's
 *  no-drag, so a real click would land on the SVG and drag the window. */
export const noDragOn = (isDesktop: boolean): string =>
  isDesktop ? "[-webkit-app-region:no-drag] [&_svg]:[-webkit-app-region:no-drag]" : "";

/** The part of the strip that holds the tabs. It does not scroll sideways: it
 *  used to, with its scrollbar "hidden" by ::-webkit-scrollbar, which Chromium
 *  ignores once scrollbar-width is set. Overflow is a menu (TabRow). */
export const TAB_ROW = "flex min-w-0 flex-1 items-end gap-1 overflow-hidden px-2 pt-1.5";

/** The bar behind the tabs. On desktop it doubles as the frameless window's title
 *  bar: the empty areas are a drag region (so the window moves, and macOS
 *  double-click-to-zoom works), while what is interactive opts out (`noDragOn`). */
export function TabStrip({ isDesktop, className, children }: { isDesktop: boolean; className?: string; children: ReactNode }) {
  return (
    <div className={cn("relative flex h-11 shrink-0 items-stretch bg-sidebar", isDesktop && "[-webkit-app-region:drag]", className)}>
      {/* The bottom line runs under the WHOLE strip; the active tab (opaque, z-10)
          paints over it, so the line is "notched" out under the selected tab and it
          merges into what is below. Drawn as an element rather than a border so
          that no clip can hide the notch. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-0 h-px bg-border" aria-hidden />
      {children}
    </div>
  );
}

/** The tabs themselves, and the menu of those that do not fit. Goes in a `TAB_ROW`. */
export function TabRow({
  tabs,
  activeTabId,
  onSelect,
  onClose,
  onUnpin,
  menu,
  isDesktop,
}: {
  tabs: StripTab[];
  activeTabId: string | null;
  onSelect: (tabId: string) => void;
  onClose: (tabId: string) => void;
  onUnpin?: (tabId: string) => void;
  /** What a right-click on a tab offers. */
  menu?: (tab: StripTab) => ReactNode;
  isDesktop: boolean;
}) {
  // Which tab's right-click menu is open.
  const [menuFor, setMenuFor] = useState<string | null>(null);
  // The strip doesn't scroll. Tabs shrink to a readable minimum, and the ones
  // that still don't fit go in the overflow menu — so it has to know how wide
  // the tabs area is. Null until measured (the server can't), which shows all.
  const areaRef = useRef<HTMLDivElement>(null);
  const [areaWidth, setAreaWidth] = useState<number | null>(null);
  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width !== undefined) setAreaWidth(width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const capacity =
    areaWidth === null ? Number.POSITIVE_INFINITY : tabCapacity(areaWidth, MIN_TAB_PX, TAB_GAP_PX);
  const { visible, overflow } = layoutTabs(tabs, activeTabId, capacity);
  const noDrag = noDragOn(isDesktop);
  return (
    <>
      <div ref={areaRef} className={"flex min-w-0 flex-1 items-end gap-1 overflow-hidden"}>
      {visible.map((t) => {
        const active = t.tabId === activeTabId;
        return (
          <DropdownMenu
            key={t.tabId}
            open={menuFor === t.tabId}
            onOpenChange={(open) => setMenuFor(open ? t.tabId : null)}
          >
            <div
              onMouseDown={(e) => {
                // Middle-click closes, like a browser.
                if (e.button === 1) {
                  e.preventDefault();
                  if (!t.fixed) onClose(t.tabId);
                }
              }}
              onContextMenu={menu && ((e) => {
                e.preventDefault();
                setMenuFor(t.tabId);
              })}
              className={cn(
                // Shrink to fit, floored at 7.5rem so a title stays readable
                // (about ten characters); past that, tabs go in the overflow menu.
                "group relative flex min-w-[7.5rem] max-w-60 shrink items-center gap-2 rounded-t-lg px-3 py-2 text-sm transition-colors",
                noDrag,
                active
                  ? "z-10 border border-b-0 border-border bg-background font-medium text-foreground shadow-[0_-2px_6px_-3px_rgba(0,0,0,0.18)]"
                  : "text-muted-foreground hover:bg-background/60"
              )}
            >
              <button
                type="button"
                onClick={() => onSelect(t.tabId)}
                aria-current={active || undefined}
                aria-label={t.label}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                title={t.label ?? t.title}
              >
                {t.icon}
                <span className="truncate">{t.title}</span>
              </button>
              {t.fixed ? null : t.pinned ? (
                // A pinned tab keeps what it shows: opening a document from it
                // opens a new tab. Its pin stands where the close button was.
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onUnpin?.(t.tabId);
                  }}
                  aria-label={`Unpin ${t.title}`}
                  title="Pinned — click to unpin"
                  className="-mr-1 shrink-0 rounded-md p-1 text-muted-foreground transition hover:bg-muted hover:text-foreground"
                >
                  <Pin className="size-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onClose(t.tabId);
                  }}
                  aria-label={`Close ${t.label ?? t.title}`}
                  className={cn(
                    "-mr-1 shrink-0 rounded-md p-1 text-muted-foreground transition hover:bg-muted hover:text-foreground",
                    active ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                  )}
                >
                  <X className="size-3.5" />
                </button>
              )}
              {/* Where the right-click menu hangs from. Never under the pointer,
                  so a plain click on the tab still just selects it. */}
              <DropdownMenuTrigger asChild>
                <span aria-hidden className="pointer-events-none absolute bottom-0 left-2 size-0" />
              </DropdownMenuTrigger>
            </div>
            {menu && <DropdownMenuContent align="start" className="min-w-44">{menu(t)}</DropdownMenuContent>}
          </DropdownMenu>
        );
      })}
      </div>
      {overflow.length > 0 && (
        // The tabs that don't fit. The menu lists EVERY tab, so it's also the
        // quickest way to any of them; picking a hidden one brings it onto the
        // strip, because the active tab always shows.
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={`${overflow.length} more ${overflow.length === 1 ? "tab" : "tabs"}`}
              title="All tabs"
              className={cn(
                "mb-2 flex h-7 shrink-0 items-center gap-0.5 rounded-md px-1.5 text-xs font-medium text-muted-foreground transition hover:bg-background hover:text-foreground",
                noDrag
              )}
            >
              <ChevronDown className="size-3.5" />
              {overflow.length}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-80 w-64 overflow-y-auto">
            {tabs.map((t) => (
              <DropdownMenuItem key={t.tabId} onSelect={() => onSelect(t.tabId)}>
                {t.tabId === activeTabId ? (
                  <Check className="size-4" />
                ) : t.pinned ? (
                  <Pin className="size-4" />
                ) : (
                  <span className="size-4 shrink-0" aria-hidden />
                )}
                {t.icon}
                <span className="min-w-0 flex-1 truncate">{t.title}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </>
  );
}

/** The + after the tabs. Its margin, and the overflow menu's, centres it in the
 *  strip with the other icons, where the row stands the tabs on its bottom line. */
export function NewTabButton({ isDesktop, label = "New tab", ...button }: { isDesktop: boolean; label?: string } & ComponentProps<"button">) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...button}
      className={cn(
        "mb-2 ml-0.5 flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition hover:bg-background hover:text-foreground",
        noDragOn(isDesktop)
      )}
    >
      <Plus className="size-4" />
    </button>
  );
}
