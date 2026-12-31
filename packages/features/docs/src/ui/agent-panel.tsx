"use client";

import { lazy, Suspense, type ComponentProps } from "react";
import type { AgentChatDock } from "./agent-chat-dock";

const LazyDock = lazy(() => import("./agent-chat-dock").then((m) => ({ default: m.AgentChatDock })));

/**
 * The agent panel, loaded when it is first opened: a page on the website has no
 * use for a chat's code until then. The panel stands on its own background, so
 * the moment before it is there is an empty panel, not a hole.
 */
export function AgentPanel(props: ComponentProps<typeof AgentChatDock>) {
  return (
    <Suspense fallback={<div className="h-full bg-background" />}>
      <LazyDock {...props} />
    </Suspense>
  );
}
