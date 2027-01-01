"use client";

import type { ComponentType, ReactNode } from "react";
import {
  Bell,
  Bot,
  BookA,
  BookOpenText,
  CodeXml,
  FileText,
  FolderKanban,
  Menu,
  NotebookPen,
  Plug,
  Shield,
  Sparkles,
  Sun,
} from "lucide-react";
import { ComingSoonBadge } from "./coming-soon";
import { useNavigation } from "./navigation";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "./sidebar";
import type { SidebarSlotMap, SidebarSlotProps } from "./sidebar-slot";
import { isDesktopApp } from "@markbase/shared/host";
import { useFlags } from "./flags";
import { useConnectedAgents } from "./agents";
import { cn } from "./utils";

// The app's main sidebar — the icon rail every feature sits beside.
//
// This is shell chrome, not a feature's: it lists what the build shipped and
// is the same wherever the app is mounted. Both shells render it — the website
// around its dashboard pages, the desktop app around the surfaces it draws
// itself — so it lives here, with the shells supplying only what differs:
// which entries they can open, the per-feature sidebar sections the web
// generates per build, and the footer (the web's signed-in user with Settings
// and Log out; the desktop's with its sign-in).
//
// Navigation goes through the port (@markbase/ui/navigation), so this knows
// neither Next's Link nor the desktop's pushState — each shell's provider does.

/** The logo, served by the website from its public folder and by the desktop app from its renderer build (vite.config.mts). */
const LOGO = "/markbase-logo.png";

/**
 * Room for the menu button that opens the main sidebar on a phone. The button
 * is fixed in the window's top left corner (AppRail draws it), over whichever
 * bar a page has there, so every such bar starts with this. How wide it is, is
 * the shell's to say, with --menu-button-inset: a shell with no button, or a
 * card with no rail, says nothing and it takes no room.
 */
export function MenuButtonRoom() {
  return <div className="w-[var(--menu-button-inset,0px)] shrink-0 md:hidden" aria-hidden />;
}

/** One entry, as a feature's manifest declares it. */
export type RailEntry = SidebarSlotProps["entry"];

// A manifest names its icon as a string, because JSON cannot hold a component.
// This is the whole mapping — deliberately explicit rather than a namespace
// import of lucide, which would pull every icon into the bundle to use two. A
// name with no entry here renders as text only.
export const FEATURE_ICONS: Record<string, ComponentType<{ className?: string }>> = {
  Bell,
  BookA,
  BookOpenText,
  Bot,
  CodeXml,
  FileText,
  FolderKanban,
  NotebookPen,
  Plug,
  Shield,
  Sparkles,
  Sun,
};

export function AppRail({
  entries,
  available,
  slots = {},
  footer,
  children,
}: {
  /** Contributed by the features this build shipped. Entries naming a flag show once it is on. */
  entries: RailEntry[];
  /**
   * The entry ids this shell can open. Omitted, every entry is a link. Given,
   * the rest are still listed — so the app reads the same everywhere — but
   * cannot be clicked, and carry a "Coming soon" tag.
   */
  available?: ReadonlySet<string>;
  /** A feature's own sidebar section, keyed by entry id, where a plain row is not enough. */
  slots?: SidebarSlotMap;
  /** The footer row — the signed-in user, in whatever form this shell has. */
  footer?: ReactNode;
  /** Rendered beside the sidebar: dialogs the footer opens. They outlive the phone's drawer, which closes. */
  children?: ReactNode;
}) {
  const { Link } = useNavigation();
  const isDesktop = isDesktopApp();
  // Desktop and web alike: the sidebar is an icon rail and stays one. It
  // does not expand on hover; each icon names itself in a tooltip instead
  // (SidebarMenuButton's `tooltip`, shown while the rail is collapsed). The
  // shells hold it closed (`open={false}` on SidebarProvider), so neither the
  // edge nor ⌘/Ctrl+B opens it. On the website, below the md breakpoint, it
  // leaves the page to the document: a menu button in the top left corner
  // opens it as a drawer, with every entry named. The desktop app keeps the
  // rail at every width; its window's buttons sit in that corner.
  // An entry that names a feature flag waits for it: hidden until the flags
  // come back, and for good for someone the flag is off for.
  const { isMobile, openMobile, setOpenMobile } = useSidebar();
  const flags: readonly string[] = useFlags();
  const shown = entries.filter((e) => !e.flag || flags.includes(e.flag));

  return (
    <>
      {/* The rail's top cap: the header-height strip above the rail, which
          itself starts below --app-header-h so the page's header row runs
          across the top. The shell that owns the rail caps it; a feature's
          header beside it is that feature's own width and never reaches over.
          On desktop the macOS traffic lights sit on this square, so it is also
          part of the window's drag region. Shown where the rail is. */}
      <div
        aria-hidden
        className={cn(
          "fixed top-0 left-0 z-10 h-[var(--app-header-h,0px)] w-(--sidebar-width-icon) border-b bg-sidebar",
          isDesktop ? "block [-webkit-app-region:drag]" : "pointer-events-none hidden md:block"
        )}
      />
      {/* Above a page's header (z-30), below its dialogs. */}
      {!isDesktop && (
        <button
          type="button"
          aria-label="Open menu"
          aria-haspopup="dialog"
          aria-expanded={openMobile}
          onClick={() => setOpenMobile(true)}
          className="fixed top-0 left-0 z-40 flex h-[var(--app-header-h,2.75rem)] w-11 items-center justify-center text-muted-foreground transition hover:text-foreground md:hidden"
        >
          <span className="relative">
            <Menu className="size-5" strokeWidth={1.5} />
            {isMobile && shown.some((e) => e.alert === "no-agents") && <NoAgentsDot className="-top-0.5 -right-1" />}
          </span>
        </button>
      )}
      <Sidebar
        collapsible="icon"
        mobile={isDesktop ? "rail" : "sheet"}
        // Lighten + un-bold every nav label (top items, project sub-items,
        // footer) — they darken to full colour on hover.
        className="[&_[data-sidebar=menu-button]]:font-normal [&_[data-sidebar=menu-button]]:text-muted-foreground [&_[data-sidebar=menu-sub-button]]:font-normal [&_[data-sidebar=menu-sub-button]]:text-muted-foreground"
      >
        {/* The logo tops the rail, which starts below the full-width header row
            (its fixed top is offset by --app-header-h), so on the desktop it is
            clear of the traffic lights. No active-item highlight, by choice. */}
        <div className="flex shrink-0 justify-center pt-2 in-data-[mobile=true]:justify-start in-data-[mobile=true]:px-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={LOGO} alt="Markbase" width={28} height={28} draggable={false} className="size-7" />
        </div>
        <SidebarContent
          className="flex-none"
          // In the drawer, going somewhere closes it, to show where you went.
          // Any link counts, a feature's own section included.
          onClick={(e) => {
            if ((e.target as Element).closest("a")) setOpenMobile(false);
          }}
        >
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu>
                {shown.map((entry) => {
                  const Icon = FEATURE_ICONS[entry.icon];
                  const enabled = !available || available.has(entry.id);
                  // A feature may supply its own section — a list, an action,
                  // live state — where this shell can open it.
                  const Slot = slots[entry.id];
                  if (Slot && enabled) return <Slot key={entry.id} entry={entry} Icon={Icon} />;
                  if (!enabled) {
                    return (
                      <SidebarMenuItem key={entry.id}>
                        {/* Not `disabled`: a disabled button swallows the pointer
                            events the tooltip needs, and the collapsed rail has
                            nothing else to say what the icon is. */}
                        <SidebarMenuButton
                          aria-disabled="true"
                          tooltip={`${entry.title} — coming soon`}
                          className="cursor-default opacity-60 hover:bg-transparent hover:text-muted-foreground active:bg-transparent"
                        >
                          {Icon ? <Icon /> : null}
                          <span>{entry.title}</span>
                          <ComingSoonBadge className="ml-auto group-data-[collapsible=icon]:hidden" />
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    );
                  }
                  return (
                    <SidebarMenuItem key={entry.id}>
                      <SidebarMenuButton asChild tooltip={entry.title}>
                        <Link href={entry.href} className="relative">
                          {Icon ? <Icon /> : null}
                          <span>{entry.title}</span>
                          {entry.alert === "no-agents" && <NoAgentsDot className="top-1.5 left-6 in-data-[mobile=true]:top-1 in-data-[mobile=true]:left-5" />}
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>

        {/* Everything below the nav, down through the footer. The divider is
            the footer's border-t (uses --border). */}
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1" />
          {footer && <SidebarFooter className="border-t">{footer}</SidebarFooter>}
        </div>
      </Sidebar>
      {children}
    </>
  );
}

/**
 * The red dot on an entry that asks for an agent, while the account has none.
 * Nothing until the answer comes: a dot that flashes up and goes is worse than
 * one that arrives a moment late.
 */
function NoAgentsDot({ className }: { className: string }) {
  const agents = useConnectedAgents();
  if (!agents || agents.length > 0) return null;
  return (
    <span
      role="img"
      aria-label="No agent connected"
      className={cn("absolute size-2 rounded-full bg-red-500 ring-2 ring-sidebar", className)}
    />
  );
}
