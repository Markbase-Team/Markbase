"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BookOpen, Lock, MoonStar } from "lucide-react";
import { inKnowledge, intoKnowledge, KNOWLEDGE_FOLDER, outOfKnowledge, type DocDream } from "@markbase/shared/docs";
import { useDocFetch } from "./doc-client";
import { invalidateDocLists, peekDocList, refreshDocList, subscribeDocLists } from "./doc-list-fetch";

// Under a document's properties: whether it is personal or in the vault's
// Knowledge folder, which the dream reads, and the button that moves it to the
// other. The same move as dragging it in the tree. A file the dream wrote says
// so instead. For the document's owner, and only where there is a dream.

export function KnowledgeSwitch({ docId, vaultId }: { docId: string; vaultId: string }) {
  const docFetch = useDocFetch();
  const [answer, setAnswer] = useState<DocDream | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const live = useRef(true);
  const listUrl = `/api/v1/docs?vault=${encodeURIComponent(vaultId)}`;

  const ask = useCallback(async () => {
    try {
      const res = await docFetch(`/api/v1/docs/${docId}/dream`, { cache: "no-store" });
      if (!res.ok) return;
      const next = (await res.json()) as DocDream;
      if (live.current) setAnswer(next);
    } catch {
      // Offline: what is shown stands.
    }
  }, [docFetch, docId]);

  // Asked when opened, and again when the vault's list is dropped: a document was moved in the tree.
  useEffect(() => {
    live.current = true;
    void ask();
    let listed = peekDocList(listUrl) !== undefined;
    const stop = subscribeDocLists(() => {
      const now = peekDocList(listUrl) !== undefined;
      if (listed && !now) void ask();
      listed = now;
    });
    return () => {
      live.current = false;
      stop();
    };
  }, [ask, listUrl]);

  if (!answer?.available) return null;

  if (answer.written) {
    return (
      <p className="mb-5 flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="dream-written">
        <MoonStar className="size-3.5 shrink-0" />
        Written by the dream from this vault&rsquo;s {KNOWLEDGE_FOLDER} folder. It keeps your edits.
      </p>
    );
  }

  const { path } = answer;
  const shared = inKnowledge(path);
  async function move() {
    setBusy(true);
    const to = shared ? outOfKnowledge(path) : intoKnowledge(path);
    try {
      const res = await docFetch(`/api/v1/docs/${docId}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: to }) });
      setFailed(!res.ok);
      if (!res.ok) return;
      setAnswer({ available: true, written: false, path: to });
      invalidateDocLists();
      // The tree shows whatever this brings. One that fails is asked for again there.
      void refreshDocList(listUrl).catch(() => {});
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mb-5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground" data-testid="knowledge-switch">
      <span className="inline-flex items-center gap-1.5">
        {shared ? <BookOpen className="size-3.5 shrink-0" /> : <Lock className="size-3.5 shrink-0" />}
        {shared ? `In ${KNOWLEDGE_FOLDER}. The dream reads this.` : "Personal. The dream does not read this."}
      </span>
      <button
        type="button"
        onClick={() => void move()}
        disabled={busy}
        title={shared ? "The next dream removes what it quoted from this document" : "The dream may quote this document in its files"}
        className="rounded-md underline underline-offset-2 hover:text-foreground disabled:opacity-50"
      >
        {shared ? `Move out of ${KNOWLEDGE_FOLDER}` : `Move to ${KNOWLEDGE_FOLDER}`}
      </button>
      {failed && <span className="text-destructive">Couldn&rsquo;t move it. Try again.</span>}
    </div>
  );
}
