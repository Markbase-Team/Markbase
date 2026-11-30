"use client";

import { useEffect, type RefObject } from "react";

// Whether the right-hand panel lays over the document instead of beside it:
// the document column is narrower than the `@max-[36rem]/doc` rules allow
// for both. Watched with a ResizeObserver on the container those rules
// measure, and reported only when the answer changes, so the workspace's top
// strip can draw the panel's edge exactly when there is one below to continue.

/** Below this width (the `@max-[36rem]/doc` rules) the panel lays over the document. */
export const PANEL_OVERLAY_REM = 36;

export function usePanelOverlay(container: RefObject<HTMLElement | null>, onChange: ((overlay: boolean) => void) | undefined): void {
  useEffect(() => {
    const el = container.current;
    if (!el || !onChange || typeof ResizeObserver === "undefined") return;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    let last: boolean | null = null;
    const report = (): void => {
      const overlay = el.getBoundingClientRect().width < PANEL_OVERLAY_REM * rem;
      if (overlay !== last) {
        last = overlay;
        onChange(overlay);
      }
    };
    const ro = new ResizeObserver(report);
    ro.observe(el);
    report();
    return () => ro.disconnect();
  }, [container, onChange]);
}
