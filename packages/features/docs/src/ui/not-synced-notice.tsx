"use client";

import { useEffect, useState } from "react";
import { LimitText } from "./limit-text";
import { useDocsPorts, type NotSyncedFile } from "./ports";

// The card above the vault switcher while a free limit keeps files of this
// vault's folder on this computer alone: how many, why, and which. The desktop
// app's daemon keeps the list (packages/platform/local/src/vault/not-synced.ts)
// and sends the files again by itself, so there is nothing to press. A browser
// has no folder, and shows nothing.

/** The files of this vault's folder that are not synced, kept current. */
function useNotSynced(vaultId: string | null): NotSyncedFile[] {
  const { vaults } = useDocsPorts();
  const [seen, setSeen] = useState<{ vaultId: string; files: NotSyncedFile[] } | null>(null);
  useEffect(() => {
    if (!vaults || !vaultId) return;
    let gone = false;
    const read = () =>
      void vaults.index(vaultId).then(
        (index) => !gone && setSeen({ vaultId, files: index?.notSynced ?? [] }),
        () => {} // unreadable for now: what was shown stands
      );
    read();
    const off = vaults.onDocsChanged((p) => p.vaultId === vaultId && read());
    return () => {
      gone = true;
      off();
    };
  }, [vaults, vaultId]);
  return seen && seen.vaultId === vaultId ? seen.files : [];
}

export function NotSyncedNotice({ vaultId }: { vaultId: string | null }) {
  const files = useNotSynced(vaultId);
  if (files.length === 0) return null;
  const reasons = [...new Set(files.map((f) => f.reason))];
  return (
    <div role="status" className="flex flex-col gap-1.5 rounded-lg border bg-background p-3 text-sm shadow-md">
      <span className="font-medium">
        {files.length === 1 ? "1 file isn\u2019t synced" : `${files.length.toLocaleString("en-US")} files aren\u2019t synced`}
      </span>
      {reasons.length === 1 && <span className="text-xs text-muted-foreground"><LimitText>{reasons[0]}</LimitText></span>}
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer">Show {files.length === 1 ? "it" : "them"}</summary>
        <div className="quiet-scrollbar mt-1.5 flex max-h-40 flex-col gap-2 overflow-y-auto">
          {reasons.map((reason) => (
            <div key={reason}>
              {reasons.length > 1 && <p><LimitText>{reason}</LimitText></p>}
              <ul className="break-words text-foreground">
                {files.filter((f) => f.reason === reason).map((f) => <li key={f.path}>{f.path}</li>)}
              </ul>
            </div>
          ))}
        </div>
      </details>
      <span className="text-xs text-muted-foreground">
        {files.length === 1 ? "It stays on this computer, and syncs by itself once it fits." : "They stay on this computer, and sync by themselves once they fit."}
      </span>
    </div>
  );
}
