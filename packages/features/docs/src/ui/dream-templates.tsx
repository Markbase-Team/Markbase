"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FilePlus, Loader2 } from "lucide-react";
import { api } from "@markbase/shared/api-client";
import { isFilledIn, READY_MADE, TEMPLATE_FOLDER, type ReadyMade } from "@markbase/shared/docs";
import { Button } from "@markbase/ui/button";
import { refreshDocList } from "./doc-list-fetch";

// The files a dream fills in, inside its window. A template is an ordinary file
// (packages/shared/src/docs/templates.ts), so adding one is making a file, and
// everything after that is done in the file itself.

/** Where a template to start from goes. */
const placeOf = ({ title }: ReadyMade) => `${TEMPLATE_FOLDER}/${title}.md`;

export function DreamTemplates({ vaultId, onFiles }: { vaultId: string; /** A file was made. */ onFiles: () => void }) {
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
  const names = paths.filter(isFilledIn).map((p) => p.slice(TEMPLATE_FOLDER.length + 1).replace(/\.md$/, ""));
  const offered = READY_MADE.filter((r) => !paths.includes(placeOf(r)));

  async function add(template: ReadyMade) {
    const { title, content } = template;
    setAdding(title);
    setError(null);
    try {
      await api.json("/api/v1/docs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title, content, vault_id: vaultId, path: placeOf(template) }) });
      setAdded(title);
      setChoosing(false);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Couldn't add the template. Try again.");
    }
    await load().catch(() => {});
    onFiles();
    setAdding(null);
  }

  return (
    <div className="space-y-3 text-sm" data-testid="dream-templates">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium">Templates</p>
          <p className="text-muted-foreground">{names.length > 0 ? names.join(", ") : "You write the headings. A dream writes what goes under them, with sources."}</p>
        </div>
        {!choosing && offered.length > 0 && (
          <Button variant="outline" size="sm" onClick={() => setChoosing(true)}>
            <FilePlus />
            Add
          </Button>
        )}
      </div>
      {choosing && (
        <ul className="space-y-2">
          {offered.map((r) => (
            <li key={r.title}>
              <button type="button" disabled={adding !== null} onClick={() => void add(r)} className="flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left hover:bg-muted disabled:opacity-60">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{r.title}</span>
                  <span className="block text-muted-foreground">{r.about}</span>
                </span>
                {adding === r.title && <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" aria-label="Adding" />}
              </button>
            </li>
          ))}
        </ul>
      )}
      {added && (
        <p className="text-muted-foreground" role="status">
          Added {added}. The next dream fills it in. To change what it writes, edit the file in Dream, under Template.
        </p>
      )}
      {error && <p className="text-destructive">{error}</p>}
    </div>
  );
}
