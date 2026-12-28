"use client";

import { useEffect, useState } from "react";
import { getMarkdown, observeMarkdown } from "@markbase/shared/docs";
import { docCrdtPool } from "./doc-crdt-pool";
import { useDocsPorts } from "./ports";

/** The text of a document an editor on this page has open, as it changes. Null until it is open. */
export function useDocText(docId: string): string | null {
  const [text, setText] = useState<string | null>(null);
  const ports = useDocsPorts();

  useEffect(() => {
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
      const { doc } = await pending;
      if (stopped) {
        pool.release(docId);
        return;
      }
      const read = (): void => setText(getMarkdown(doc));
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
    };
  }, [docId, ports]);

  return text;
}
