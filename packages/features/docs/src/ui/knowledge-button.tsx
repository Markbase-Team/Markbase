"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BookPlus, Lock, MoonStar } from "lucide-react";
import { toast } from "sonner";
import { inKnowledge, intoKnowledge, intoPrivate, isTemplate, KNOWLEDGE, PRIVATE_FOLDER, type DocDream } from "@markbase/shared/docs";
import { Button } from "@markbase/ui/button";
import { useDocFetch } from "./doc-client";
import { invalidateDocLists, peekDocList, refreshDocList, subscribeDocLists } from "./doc-list-fetch";

// In a document's header: the button that moves it into the vault's Private
// folder, which the dream does not read, or to Knowledge. The same move as dragging it in
// the tree. In a team's vault it is also what shares a document with the team,
// and only its author can take it back. A file the dream wrote says so
// instead. Only where there is a dream or a team.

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
        title={`Written by the dream from this vault's ${KNOWLEDGE}. It keeps your edits.`}
        className="inline-flex items-center gap-1.5 whitespace-nowrap px-2 py-1 text-xs text-muted-foreground"
        data-testid="dream-written"
      >
        <MoonStar className="size-3.5 shrink-0" />
        <span className="@max-[32rem]:sr-only">Written by dream</span>
      </span>
    );
  }

  const { id, path, kind, mine } = answer;
  // It is in neither: the dream fills a file in from it.
  if (isTemplate(path)) return null;
  const read = inKnowledge(path, kind);
  // Somebody else's document: nobody but them can take it from the team.
  if (!mine && read) return null;
  const about = {
    personal: read ? "The dream reads this. Made private, the next dream removes what it quoted from it." : "Not read by the dream. Moved back, the dream may quote it in its files.",
    team: read ? "Everyone in this vault can open this. Made private, only you can." : "Only you can open this. Moved to Knowledge, everyone in this vault can, with its history.",
  }[kind];
  const label = `Move to ${read ? PRIVATE_FOLDER : KNOWLEDGE}`;
  async function move() {
    setBusy(true);
    const to = read ? intoPrivate(path, kind) : intoKnowledge(path, kind);
    try {
      const res = await docFetch(`/api/v1/docs/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: to }) });
      if (res.status === 403) {
        toast.error(((await res.json()) as { error: string }).error);
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setAnswer({ available: true, written: false, id, path: to, kind, mine });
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
      title={about}
      className="h-7 gap-1.5 px-2.5 text-xs"
      data-testid="knowledge-button"
    >
      {read ? <Lock className="size-3.5" /> : <BookPlus className="size-3.5" />}
      <span className="@max-[32rem]:sr-only">{label}</span>
    </Button>
  );
}
