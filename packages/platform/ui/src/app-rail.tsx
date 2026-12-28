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
  NotebookPen,
  Plug,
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
  /** Rendered inside the sidebar after everything else: dialogs the footer opens. */
  children?: ReactNode;
}) {
  const { Link } = useNavigation();
  const isDesktop = isDesktopApp();
  // Desktop and web alike: the sidebar is an icon rail and stays one. It
  // does not expand on hover; each icon names itself in a tooltip instead
  // (SidebarMenuButton's `tooltip`, shown while the rail is collapsed). The
  // shells hold it closed (`open={false}` on SidebarProvider), so neither the
  // edge nor ⌘/Ctrl+B opens it. Below the md breakpoint it is still that
  // rail (`mobile="rail"`), not a drawer: a window made narrow used to lose
  // its main navigation outright.
  // An entry that names a feature flag waits for it: hidden until the flags
  // come back, and for good for someone the flag is off for.
  const flags: readonly string[] = useFlags();
  const shown = entries.filter((e) => !e.flag || flags.includes(e.flag));

  return (
    <>
      {/* The rail's top cap: the header-height strip above the rail, which
          itself starts below --app-header-h so the page's header row runs
          across the top. The shell that owns the rail caps it; a feature's
          header beside it is that feature's own width and never reaches over.
          On desktop the macOS traffic lights sit on this square, so it is also
          part of the window's drag region. Shown at every width, like the rail. */}
      <div
        aria-hidden
        className={cn(
          "fixed top-0 left-0 z-10 block h-[var(--app-header-h,0px)] w-(--sidebar-width-icon) border-b bg-sidebar",
          isDesktop ? "[-webkit-app-region:drag]" : "pointer-events-none"
        )}
      />
      <Sidebar
        collapsible="icon"
        mobile="rail"
        // Lighten + un-bold every nav label (top items, project sub-items,
        // footer) — they darken to full colour on hover.
        className="[&_[data-sidebar=menu-button]]:font-normal [&_[data-sidebar=menu-button]]:text-muted-foreground [&_[data-sidebar=menu-sub-button]]:font-normal [&_[data-sidebar=menu-sub-button]]:text-muted-foreground"
      >
        {/* The logo tops the rail, which starts below the full-width header row
            (its fixed top is offset by --app-header-h), so on the desktop it is
            clear of the traffic lights. No active-item highlight, by choice. */}
        <div className="flex shrink-0 justify-center pt-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={LOGO} alt="Markbase" width={28} height={28} draggable={false} className="size-7" />
        </div>
        <SidebarContent className="flex-none">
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
                          {entry.alert === "no-agents" && <NoAgentsDot />}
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

        {children}
      </Sidebar>
    </>
  );
}

/**
 * The red dot on an entry that asks for an agent, while the account has none.
 * Nothing until the answer comes: a dot that flashes up and goes is worse than
 * one that arrives a moment late.
 */
function NoAgentsDot() {
  const agents = useConnectedAgents();
  if (!agents || agents.length > 0) return null;
  return (
    <span
      role="img"
      aria-label="No agent connected"
      className="absolute top-1.5 left-6 size-2 rounded-full bg-red-500 ring-2 ring-sidebar"
    />
  );
}
