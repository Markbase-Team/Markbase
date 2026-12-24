"use client";

// "Show me where it says that": a quote names a document and a
// passage. The document may be the one on screen, one open in another tab, or
// one not loaded yet, so the request is kept here until the view that holds
// the document can scroll to the passage and flash it.

import { useEffect } from "react";

export interface QuoteJump {
  docId: string;
  quote: string;
}

const collapse = (s: string): string => s.replace(/\s+/g, " ").trim();

/**
 * What to look for on the page: a quote is the document's markdown, the page
 * shows it drawn. The marks go, a link keeps its words, and the longest piece
 * between line breaks and table bars is the one most surely on the page.
 */
export function quoteProbe(quote: string): string {
  const text = quote
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:[-*+]|#{1,6}|>|\d+\.)\s+/gm, "")
    .replace(/[*`]/g, "");
  const pieces = text.split(/\n|\|/).map(collapse);
  return pieces.reduce((best, piece) => (piece.length > best.length ? piece : best), "");
}

let pending: QuoteJump | null = null;
const listeners = new Set<() => void>();

/** Ask for a document's passage to be scrolled to and flashed once the document is on screen. */
export function requestQuoteJump(jump: QuoteJump): void {
  pending = jump;
  for (const listener of listeners) listener();
}

/** How long a view keeps trying while its document loads: every RETRY_MS, TRIES times. */
export const RETRY_MS = 250;
export const TRIES = 24;

/**
 * Serve the jumps for the documents this view holds. `jump` scrolls to the
 * quote and says whether it found it; while it does not (the editor is still
 * loading, or the view is not yet on screen) it is tried again for a while.
 */
export function useQuoteJump(holds: (docId: string) => boolean, jump: (docId: string, quote: string) => boolean): void {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const attempt = (left: number) => {
      timer = null;
      const want = pending;
      if (!want || !holds(want.docId)) return;
      if (jump(want.docId, want.quote) || left <= 1) {
        pending = null;
        return;
      }
      timer = setTimeout(() => attempt(left - 1), RETRY_MS);
    };
    const start = () => {
      if (timer) clearTimeout(timer);
      // After the click's own render: the document asked for is on screen by then.
      timer = setTimeout(() => attempt(TRIES), 0);
    };
    listeners.add(start);
    start();
    return () => {
      listeners.delete(start);
      if (timer) clearTimeout(timer);
    };
  }, [holds, jump]);
}
