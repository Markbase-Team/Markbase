"use client";

import { useEffect, useState } from "react";
import { getMarkdown, observeMarkdown } from "@markbase/shared/docs";
import { docCrdtPool } from "./doc-crdt-pool";
import { useDocsPorts } from "./ports";

const whole = (markdown: string): string => markdown;

/**
 * The text of a document an editor on this page has open, as it changes. Null
 * until it is open, and for no document. `pick` is for a caller that needs only
 * something worked out from the text: it renders again when that changes, not
 * on every keystroke. Give it a function that stays the same between renders.
 */
export function useDocText(docId: string | null, pick: (markdown: string) => string = whole): string | null {
  const [text, setText] = useState<string | null>(null);
  const ports = useDocsPorts();

  useEffect(() => {
    if (docId === null) return;
    const pool = docCrdtPool(ports);
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let stop = (): void => {};
    const start = async (): Promise<void> => {
      // `join`, not `acquire`: opening the document is the editor's (useDocVersions).
      const pending = pool.join(docId);
      if (!pending) {
        retry = setTimeout(() => void start(), 300);
        return;
      }
      const entry = await pending.catch(() => null);
      if (!entry) {
        pool.release(docId); // it failed to open, which the editor says
        return;
      }
      const { doc } = entry;
      if (stopped) {
        pool.release(docId);
        return;
      }
      const read = (): void => setText(pick(getMarkdown(doc)));
      const unobserve = observeMarkdown(doc, read);
      stop = () => {
        unobserve();
        pool.release(docId);
      };
      read();
    };
    void start();
    return () => {
      stopped = true;
      clearTimeout(retry);
      stop();
      setText(null); // another document's text is not this one's
    };
  }, [docId, pick, ports]);

  return text;
}
