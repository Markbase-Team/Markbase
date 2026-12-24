"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BookPlus, BookX, MoonStar } from "lucide-react";
import { toast } from "sonner";
import { inKnowledge, intoKnowledge, KNOWLEDGE_FOLDER, outOfKnowledge, type DocDream } from "@markbase/shared/docs";
import { Button } from "@markbase/ui/button";
import { useDocFetch } from "./doc-client";
import { invalidateDocLists, peekDocList, refreshDocList, subscribeDocLists } from "./doc-list-fetch";

// In a document's header: the button that moves it into the vault's Knowledge
// folder, which the dream reads, or back out. The same move as dragging it in
// the tree. A file the dream wrote says so instead. For the document's owner,
// and only where there is a dream.

export function KnowledgeButton({ docId, vaultId }: { docId: string; vaultId: string }) {
  const docFetch = useDocFetch();
  const [answer, setAnswer] = useState<DocDream | null>(null);
  const [busy, setBusy] = useState(false);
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
      <span
        title={`Written by the dream from this vault's ${KNOWLEDGE_FOLDER} folder. It keeps your edits.`}
        className="inline-flex items-center gap-1.5 whitespace-nowrap px-2 py-1 text-xs text-muted-foreground"
        data-testid="dream-written"
      >
        <MoonStar className="size-3.5 shrink-0" />
        <span className="@max-[32rem]:sr-only">Written by dream</span>
      </span>
    );
  }

  const { path } = answer;
  const shared = inKnowledge(path);
  const label = shared ? `Move out of ${KNOWLEDGE_FOLDER}` : `Move into ${KNOWLEDGE_FOLDER}`;
  async function move() {
    setBusy(true);
    const to = shared ? outOfKnowledge(path) : intoKnowledge(path);
    try {
      const res = await docFetch(`/api/v1/docs/${docId}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: to }) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setAnswer({ available: true, written: false, path: to });
      invalidateDocLists();
      // The tree shows whatever this brings. One that fails is asked for again there.
      void refreshDocList(listUrl).catch(() => {});
    } catch {
      toast.error("Couldn't move it. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={() => void move()}
      disabled={busy}
      title={shared ? "The dream reads this. Moved out, the next dream removes what it quoted from it." : "Personal. Moved in, the dream may quote it in its files."}
      className="h-7 gap-1.5 px-2.5 text-xs"
      data-testid="knowledge-button"
    >
      {shared ? <BookX className="size-3.5" /> : <BookPlus className="size-3.5" />}
      <span className="@max-[32rem]:sr-only">{label}</span>
    </Button>
  );
}
