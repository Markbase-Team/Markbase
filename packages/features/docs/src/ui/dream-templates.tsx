"use client";

import { useCallback, useContext, useEffect, useRef, useState, type FormEvent } from "react";
import { FilePlus, Loader2, Plus } from "lucide-react";
import { api } from "@markbase/shared/api-client";
import { isFilledIn, NEW_TEMPLATE, READY_MADE, TEMPLATE_FOLDER } from "@markbase/shared/docs";
import { Button } from "@markbase/ui/button";
import { Input } from "@markbase/ui/input";
import { refreshDocList } from "./doc-list-fetch";
import { OpenDoc } from "./open-doc";

// The files a dream fills in, inside its window. A template is an ordinary file
// (packages/shared/src/docs/templates.ts), so adding one is making a file, and
// everything after that is done in the file itself.

/** Where a template of this name goes. A name is one file's, so it makes no folder, and braces are for templates that repeat. */
const placeOf = (title: string) => `${TEMPLATE_FOLDER}/${title.replace(/[/\\:*?"<>|{}]+/g, "-")}.md`;

/** `onFiles`: a file was made. `onOpened`: the new one is on screen, behind the window. */
export function DreamTemplates({ vaultId, onFiles, onOpened }: { vaultId: string; onFiles: () => void; onOpened: () => void }) {
  const openDoc = useContext(OpenDoc);
  const [paths, setPaths] = useState<string[] | null>(null);
  /** The name being typed for a new one. */
  const [name, setName] = useState<string | null>(null);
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
  const offered = READY_MADE.filter((r) => !paths.includes(placeOf(r.title)));

  /** Make the file. Its id, or null when that failed, and then the window says why. */
  async function make(title: string, content: string): Promise<string | null> {
    setAdding(title);
    setError(null);
    try {
      const { doc } = await api.json<{ doc: { id: string } }>("/api/v1/docs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title, content, vault_id: vaultId, path: placeOf(title) }) });
      onFiles();
      return doc.id;
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Couldn't add the template. Try again.");
      return null;
    } finally {
      setAdding(null);
    }
  }

  async function add(title: string, content: string) {
    if (!(await make(title, content))) return;
    setAdded(title);
    await load().catch(() => {});
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    const title = name!.trim();
    if (!title || adding) return;
    if (paths!.some((p) => p.toLowerCase() === placeOf(title).toLowerCase())) return setError("There is a template with this name already.");
    const id = await make(title, NEW_TEMPLATE);
    if (!id) return;
    openDoc(id, title);
    onOpened();
  }

  return (
    <div className="space-y-3 text-sm" data-testid="dream-templates">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium">Templates</p>
          <p className="text-muted-foreground">{names.length > 0 ? names.join(", ") : "You write the headings. A dream writes what goes under them, with sources."}</p>
        </div>
        {name === null && (
          <Button variant="outline" size="sm" disabled={adding !== null} onClick={() => setName("")}>
            <FilePlus />
            New template
          </Button>
        )}
      </div>
      {name !== null && (
        <form onSubmit={(e) => void create(e)} className="flex gap-2">
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="What the file is called" aria-label="Name of the new template" />
          <Button type="submit" variant="outline" disabled={!name.trim() || adding !== null}>
            {adding !== null && <Loader2 className="animate-spin" />}
            Create
          </Button>
        </form>
      )}
      {offered.map(({ title, about, content }) => (
        <button key={title} type="button" disabled={adding !== null} onClick={() => void add(title, content)} className="flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left hover:bg-muted disabled:opacity-60">
          <span className="min-w-0 flex-1">
            <span className="block font-medium">{title}</span>
            <span className="block text-muted-foreground">{about}</span>
          </span>
          {adding === title ? <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" aria-label="Adding" /> : <Plus className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
        </button>
      ))}
      {added && (
        <p className="text-muted-foreground" role="status">
          Added {added}. The next dream fills it in. To change what it writes, edit the file in Dream, under Template.
        </p>
      )}
      {error && <p className="text-destructive">{error}</p>}
    </div>
  );
}
