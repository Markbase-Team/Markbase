"use client";

import { useEffect, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { documentIdFromPath, documentPath } from "@markbase/shared/document-url";
import { EMBED_READY_MESSAGE } from "@markbase/shared/embed-cookies";
import { cn } from "@markbase/ui/utils";
import { DocsShell, EmbedModeProvider, browserDocsPorts, hostedAgentPort, type DocsRouting } from "@markbase/docs/ui";

/**
 * Where this shell puts documents, bound to the docs surface.
 *
 * The package asks for both directions — it writes a URL when you open a tab
 * and reads one back on load and on Back — and knows neither, so a desktop
 * shell routing on other paths supplies its own pair and reuses the surface
 * unchanged.
 *
 * This lives in a Client Component, and that is the whole reason the file
 * exists. `DocsRouting` is two METHODS, `DocsShell` is a Client Component, and
 * functions cannot cross the server/client boundary — React refuses with
 * "Functions cannot be passed directly to Client Components". The layout above
 * is an async Server Component (it reads the session), so building the object
 * there and passing it down threw on every render of /dashboard/documents.
 *
 * Declared here instead, it never crosses the boundary: the layout passes only
 * strings, and the routing object is created on the client where it is used.
 */
const routing: DocsRouting = { docUrl: documentPath, idFromPath: documentIdFromPath };

export function DocsSurface({
  userId,
  userName,
  embed,
  hostedAgent,
  children,
}: {
  userId: string | null;
  userName: string;
  /** Inside a card's frame (lib/embed-mode): the documents surface without the rest of the app. */
  embed: boolean;
  /** Markbase has an agent of its own to offer them (server/hosted-agent.ts). */
  hostedAgent: boolean;
  children: React.ReactNode;
}) {
  const asked = useSearchParams().get("embed") === "1";
  // Inside a card's frame, tell the card the app is showing; it takes the
  // frame away if this never comes (a host that blocked it says nothing).
  // The message carries nothing but its name.
  useEffect(() => {
    if (!(embed || asked) || window.parent === window) return;
    window.parent.postMessage({ type: EMBED_READY_MESSAGE }, "*");
  }, [embed, asked]);
  // In a card the person is in their agent already.
  const withAgent = hostedAgent && !embed && !asked;
  const ports = useMemo(() => (withAgent ? { ...browserDocsPorts, agent: hostedAgentPort() } : browserDocsPorts), [withAgent]);
  return (
    <EmbedModeProvider embed={embed || asked}>
      {/* A browser: links open in a new tab, and there are no local vaults, no
          agent on this machine, no snapshots served from disk. The desktop shell supplies all
          of those from its bridge. */}
      {/* Fixed, like the rail beside it. Pulled past its edge with a trackpad,
          Chrome on a Mac slides the page's contents and leaves what is fixed
          where it is, so the file list came away from the rail and left a blank
          column between them. Not `overscroll-behavior`: that also turns off
          the browser's two-finger swipe back. On a phone the rail is a drawer
          (AppRail), and the documents have the whole width. */}
      <div className={cn("fixed inset-y-0 right-0", embed ? "left-0" : "left-0 md:left-(--sidebar-width-icon)")}>
        <DocsShell userId={userId} userName={userName} routing={routing} ports={ports}>
          {children}
        </DocsShell>
      </div>
    </EmbedModeProvider>
  );
}
