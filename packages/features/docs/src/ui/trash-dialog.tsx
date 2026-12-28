"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { DocIcon } from "./doc-icon";
import { api } from "@markbase/shared/api-client";
import { folderOf } from "@markbase/shared/folders";
import type { TrashedDoc, VaultTrash } from "@markbase/shared/docs";
import { Button } from "@markbase/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@markbase/ui/dialog";
import { RelativeTime } from "@markbase/ui/relative-time";

/** Where a document goes back to, in words. */
function placeOf(doc: TrashedDoc): string {
  if (doc.tab_of !== null) return `Tab in ${doc.tab_of || "Untitled"}`;
  return folderOf(doc.path ?? "") || "Top of the vault";
}

/** A vault's deleted documents, each with a button that brings it back. */
export function TrashDialog({ vault, onClose, onRestored }: { vault: { id: string; name: string }; onClose: () => void; /** A document is back: the vault's list has changed. */ onRestored: () => void }) {
  const [trash, setTrash] = useState<VaultTrash | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setTrash(await api.json<VaultTrash>(`/api/v1/vaults/${encodeURIComponent(vault.id)}/trash`, { cache: "no-store" }));
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Couldn't open the trash.");
    }
  }, [vault.id]);
  useEffect(() => void load(), [load]);

  async function restore(doc: TrashedDoc) {
    setRestoring(doc.id);
    try {
      await api.json(`/api/v1/docs/${encodeURIComponent(doc.id)}/untrash`, { method: "POST" });
      toast.success(`Restored ${doc.title || "Untitled"}`);
      onRestored();
      // Asked again, not edited here: a tab can bring its document back with it.
      await load();
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : "Couldn't restore it.");
    } finally {
      setRestoring(null);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="gap-4" data-testid="trash-dialog">
        <DialogHeader className="border-b-0 pb-0">
          <DialogTitle className="flex items-center gap-2.5 text-lg">
            <Trash2 className="size-5" />
            Trash
          </DialogTitle>
          <DialogDescription>Documents deleted from {vault.name}. A restored one goes back where it was, with its comments, history and sharing.</DialogDescription>
        </DialogHeader>
        {error ? (
          <div className="flex items-center justify-between gap-3 text-sm">
            <p className="text-destructive">{error}</p>
            <Button variant="outline" size="sm" onClick={() => void load()}>
              Try again
            </Button>
          </div>
        ) : !trash ? (
          <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Loading" />
        ) : trash.docs.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing here.</p>
        ) : (
          <ul className="-mx-2 max-h-[50vh] overflow-y-auto">
            {trash.docs.map((doc) => (
              <li key={doc.id} className="flex items-center gap-3 rounded-md px-2 py-2 hover:bg-accent">
                <DocIcon path={doc.path} className="size-4" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{doc.title || "Untitled"}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {placeOf(doc)}, deleted <RelativeTime value={doc.deleted_at} />
                  </p>
                </div>
                <Button variant="outline" size="sm" disabled={restoring !== null} aria-label={`Restore ${doc.title || "Untitled"}`} onClick={() => void restore(doc)}>
                  {restoring === doc.id && <Loader2 className="animate-spin" />}
                  Restore
                </Button>
              </li>
            ))}
          </ul>
        )}
        {trash?.more && !error && <p className="text-xs text-muted-foreground">Only the newest are shown.</p>}
      </DialogContent>
    </Dialog>
  );
}
