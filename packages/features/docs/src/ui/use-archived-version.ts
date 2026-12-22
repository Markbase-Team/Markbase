"use client";

// A version the server archived (version-archive.ts), for the version
// preview: it is no longer in the open Y.Doc, so its text and what changed in
// it come from the API, and restoring it is the API's restore.

import { useEffect, useState } from "react";
import type { DiffSegment, DocJSON } from "@markbase/shared/docs";
import { useDocFetch } from "./doc-client";

export interface ArchivedVersionView {
  diff: DiffSegment[] | null;
  docJson: DocJSON | null;
  /** The version could not be read. */
  failed: boolean;
  /** Make it the document's text, as a new edit. False when the server refused. */
  restore: () => Promise<boolean>;
}

/** Pass `enabled: false` for a version the Y.Doc still holds: nothing is asked. */
export function useArchivedVersion(docId: string, index: number, enabled: boolean): ArchivedVersionView {
  const docFetch = useDocFetch();
  const [read, setRead] = useState<{ key: string; diff: DiffSegment[] | null; docJson: DocJSON | null; failed: boolean } | null>(null);
  const key = `${docId}:${index}`;

  useEffect(() => {
    if (!enabled) return;
    let gone = false;
    void (async () => {
      try {
        const [at, diff] = await Promise.all([
          docFetch(`/api/v1/docs/${docId}/at?version=${index}`, { cache: "no-store" }),
          docFetch(`/api/v1/docs/${docId}/diff?from=${Math.max(index - 1, 0)}&to=${index}`, { cache: "no-store" }),
        ]);
        if (!at.ok || !diff.ok) throw new Error(`HTTP ${at.ok ? diff.status : at.status}`);
        const [{ doc_json }, { segments }] = (await Promise.all([at.json(), diff.json()])) as [{ doc_json: DocJSON }, { segments: DiffSegment[] }];
        if (!gone) setRead({ key, diff: segments, docJson: doc_json, failed: false });
      } catch {
        if (!gone) setRead({ key, diff: null, docJson: null, failed: true });
      }
    })();
    return () => {
      gone = true;
    };
  }, [docFetch, docId, index, enabled, key]);

  const current = read?.key === key ? read : null;
  return {
    diff: current?.diff ?? null,
    docJson: current?.docJson ?? null,
    failed: current?.failed ?? false,
    restore: async () => {
      try {
        const res = await docFetch(`/api/v1/docs/${docId}/restore`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ version: index }),
        });
        return res.ok;
      } catch {
        return false;
      }
    },
  };
}
