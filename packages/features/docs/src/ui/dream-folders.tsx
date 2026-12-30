"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FolderPlus, Loader2 } from "lucide-react";
import { api } from "@markbase/shared/api-client";
import { filledFolder, isFilledIn, KNOWLEDGE, READY_MADE, TEMPLATE_FOLDER, type ReadyMade, type VaultKind } from "@markbase/shared/docs";
import { Button } from "@markbase/ui/button";
import { refreshDocList } from "./doc-list-fetch";

// The folders a dream fills in, inside its window. A template is an ordinary
// file (packages/shared/src/docs/templates.ts), so adding a folder is making a
// few files, and everything after that is done in the files themselves.

/** Where a ready-made folder goes. In a team's vault only Knowledge is everyone's. */
const placeOf = (folder: ReadyMade, kind: VaultKind) => (kind === "team" ? `${KNOWLEDGE}/${folder.name}` : folder.name);

export function DreamFolders({ vaultId, kind, onFiles }: { vaultId: string; kind: VaultKind; /** Files were made. */ onFiles: () => void }) {
  const [paths, setPaths] = useState<string[] | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const live = useRef(true);

  const load = useCallback(async () => {
    const list = await refreshDocList<{ docs?: { path: string | null }[] }>(`/api/v1/docs?vault=${encodeURIComponent(vaultId)}`);
    if (live.current) setPaths((list.docs ?? []).flatMap((d) => d.path ?? []));
  }, [vaultId]);
  useEffect(() => {
    live.current = true;
    // Without the list there is nothing to offer that may be there already.
    load().catch(() => {});
    return () => {
      live.current = false;
    };
  }, [load]);

  if (!paths) return null;
  const folders = [...new Set(paths.filter((p) => isFilledIn(p, kind)).map(filledFolder))];
  const offered = READY_MADE.filter((r) => !folders.includes(placeOf(r, kind)));

  async function add(folder: ReadyMade) {
    setAdding(folder.name);
    setError(null);
    try {
      for (const { title, content } of folder.files) {
        const path = `${placeOf(folder, kind)}/${TEMPLATE_FOLDER}/${title}.md`;
        // One that was made before the last try failed.
        if (paths!.includes(path)) continue;
        await api.json("/api/v1/docs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title, content, vault_id: vaultId, path }) });
      }
      setAdded(folder.name);
      setChoosing(false);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Couldn't add the folder. Try again.");
    }
    await load().catch(() => {});
    onFiles();
    setAdding(null);
  }

  return (
    <div className="space-y-3 text-sm" data-testid="dream-folders">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium">Folders it fills in</p>
          <p className="text-muted-foreground">{folders.length > 0 ? folders.map((f) => f.split("/").at(-1) || "This vault").join(", ") : "You write the headings. A dream writes what goes under them, with sources."}</p>
        </div>
        {!choosing && offered.length > 0 && (
          <Button variant="outline" size="sm" onClick={() => setChoosing(true)}>
            <FolderPlus />
            Add
          </Button>
        )}
      </div>
      {choosing && (
        <ul className="space-y-2">
          {offered.map((r) => (
            <li key={r.name}>
              <button type="button" disabled={adding !== null} onClick={() => void add(r)} className="flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left hover:bg-muted disabled:opacity-60">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{r.name}</span>
                  <span className="block text-muted-foreground">{r.about}</span>
                </span>
                {adding === r.name && <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" aria-label="Adding" />}
              </button>
            </li>
          ))}
        </ul>
      )}
      {added && (
        <p className="text-muted-foreground" role="status">
          Added {added}. The next dream fills it in. To change what it writes, edit the files in its {TEMPLATE_FOLDER} folder.
        </p>
      )}
      {error && <p className="text-destructive">{error}</p>}
    </div>
  );
}
