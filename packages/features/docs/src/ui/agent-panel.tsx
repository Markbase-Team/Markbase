"use client";

import { lazy, Suspense, type ComponentProps } from "react";
import type { AgentTabsPanel } from "./agent-tabs-panel";

const LazyPanel = lazy(() => import("./agent-tabs-panel").then((m) => ({ default: m.AgentTabsPanel })));

/**
 * The agent panel, loaded when it is first opened: a page on the website has no
 * use for a chat's code until then. The panel stands on its own background, so
 * the moment before it is there is an empty panel, not a hole.
 */
export function AgentPanel(props: ComponentProps<typeof AgentTabsPanel>) {
  return (
    <Suspense fallback={<div className="h-full bg-background" />}>
      <LazyPanel {...props} />
    </Suspense>
  );
}
