"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, ChevronRight, Loader2, Search } from "lucide-react";
import { api } from "@markbase/shared/api-client";
import type { LinkedDoc, LinkedDocs } from "@markbase/shared/docs/doc-links";
import { folderOf } from "@markbase/shared/folders";
import { intentFromClick, type OpenIntent } from "@markbase/shared/docs/workspace-tabs";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@markbase/ui/dialog";
import { cn } from "@markbase/ui/utils";
import { useActiveDocId } from "./active-doc";
import { readLocalJson, removeLocal, writeLocalJson } from "./local-store";

/** The section under the open file never lists more than this. */
const SHOWN = 5;
/** The window's list asks for this many at a time. */
const PAGE = 50;

type OpenDoc = (docId: string, title: string | undefined, intent: OpenIntent) => void;

/**
 * PROTOTYPE: which of the two versions to show, while one is being chosen.
 * "highlight" marks linked files where they are in the list; "section" lists
 * them under the open file. The one not chosen is deleted, with this.
 */
export function linkedFilesMode(): "highlight" | "section" {
  return readLocalJson("mb:linkedFiles") === "highlight" ? "highlight" : "section";
}

function ask(docId: string, query: Record<string, string | number>): Promise<LinkedDocs> {
  const params = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]));
  return api.json<LinkedDocs>(`/api/v1/docs/${encodeURIComponent(docId)}/linked?${params}`, { cache: "no-store" });
}

/** The last answer for each document, so coming back to one does not make the list jump. */
const lastAnswers = new Map<string, LinkedDocs>();

function useLinked(docId: string, most: number): LinkedDocs | null {
  const key = `${docId}:${most}`;
  const [answer, setAnswer] = useState<{ key: string; linked: LinkedDocs } | null>(null);
  useEffect(() => {
    let left = false;
    const load = () =>
      ask(docId, { most })
        .then((linked) => {
          lastAnswers.set(key, linked);
          if (!left) setAnswer({ key, linked });
        })
        // Offline, or a file only on this machine: the list goes without it.
        .catch(() => {});
    void load();
    window.addEventListener("focus", load);
    return () => {
      left = true;
      window.removeEventListener("focus", load);
    };
  }, [docId, key, most]);
  return answer?.key === key ? answer.linked : (lastAnswers.get(key) ?? null);
}

function Direction({ doc, className }: { doc: LinkedDoc; className?: string }) {
  const [Icon, says] =
    doc.to && doc.from ? [ArrowLeftRight, "Linked both ways"] : doc.to ? [ArrowUpRight, "This file links to it"] : [ArrowDownLeft, "It links to this file"];
  return (
    <span title={says} className={cn("shrink-0 text-muted-foreground", className)}>
      <Icon className="size-3.5" aria-hidden />
      <span className="sr-only">{says}</span>
    </span>
  );
}

const FOLDED_KEY = "mb:linkedFilesFolded";

/** The open file's linked files, directly under it in the sidebar. */
export function LinkedSection({ docId, title, indent, onOpenDoc }: { docId: string; title: string; indent: number; onOpenDoc: OpenDoc }) {
  const linked = useLinked(docId, SHOWN + 1);
  const [folded, setFolded] = useState(() => readLocalJson(FOLDED_KEY) === true);
  const [all, setAll] = useState(false);
  const section = useRef<HTMLLIElement>(null);
  const there = Boolean(linked?.total);
  // Under a file at the bottom of the list it would open out of sight.
  useEffect(() => {
    if (there) section.current?.scrollIntoView?.({ block: "nearest" });
  }, [there]);
  if (!linked?.total) return null;
  // One more than the usual five takes the room "See all" would.
  const shown = linked.total > SHOWN + 1 ? linked.docs.slice(0, SHOWN) : linked.docs;
  return (
    <li ref={section} className="mb-2 list-none pt-0.5 pr-1" style={{ paddingLeft: `${indent}px` }} data-testid="linked-files">
      <div className="border-l-2 border-primary pl-1.5">
        <button
          type="button"
          aria-expanded={!folded}
          onClick={() => {
            setFolded(!folded);
            if (folded) removeLocal(FOLDED_KEY);
            else writeLocalJson(FOLDED_KEY, true);
          }}
          className="flex h-6 w-full items-center gap-1 rounded-md px-1.5 text-left text-xs text-muted-foreground hover:bg-muted"
        >
          <span>Linked files</span>
          <span className="tabular-nums">{linked.total.toLocaleString()}</span>
          <ChevronRight className={cn("size-3 shrink-0 transition-transform", !folded && "rotate-90")} aria-hidden />
        </button>
        {!folded && (
          <ul>
            {shown.map((doc) => (
              <li key={doc.id}>
                <button
                  type="button"
                  title={doc.path ?? undefined}
                  onClick={(e) => onOpenDoc(doc.id, doc.title, intentFromClick(e))}
                  className="flex h-7 w-full items-center gap-1.5 rounded-md px-1.5 text-left text-[13px] text-foreground/80 hover:bg-muted"
                >
                  <Direction doc={doc} />
                  <span className="min-w-0 flex-1 truncate">{doc.title || "Untitled"}</span>
                </button>
              </li>
            ))}
            {linked.total > shown.length && (
              <li>
                <button
                  type="button"
                  onClick={() => setAll(true)}
                  className="flex h-7 w-full items-center rounded-md px-1.5 text-left text-[13px] font-medium hover:bg-muted"
                >
                  See all {linked.total.toLocaleString()}
                </button>
              </li>
            )}
          </ul>
        )}
      </div>
      {all && <LinkedDialog docId={docId} title={title} counts={linked} onOpenDoc={onOpenDoc} onClose={() => setAll(false)} />}
    </li>
  );
}

/** Every linked file of a document: searchable, by which way the link goes, fetched as it is scrolled. */
function LinkedDialog({ docId, title, counts, onOpenDoc, onClose }: { docId: string; title: string; counts: LinkedDocs; onOpenDoc: OpenDoc; onClose: () => void }) {
  const [side, setSide] = useState<"to" | "from">(counts.to > 0 ? "to" : "from");
  const [search, setSearch] = useState("");
  const [list, setList] = useState<{ docs: LinkedDoc[]; found: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const asked = useRef(0);
  const busy = useRef(false);

  const load = useCallback(
    async (skip: number) => {
      const mine = ++asked.current;
      busy.current = true;
      setFailed(false);
      try {
        const page = await ask(docId, { side, search, skip, most: PAGE });
        if (mine !== asked.current) return;
        setList((at) => ({ found: page.found, docs: skip > 0 && at ? [...at.docs, ...page.docs] : page.docs }));
      } catch {
        if (mine === asked.current) setFailed(true);
      } finally {
        if (mine === asked.current) busy.current = false;
      }
    },
    [docId, side, search],
  );
  useEffect(() => {
    const wait = setTimeout(() => void load(0), search ? 150 : 0);
    return () => clearTimeout(wait);
  }, [load, search]);

  const more = list !== null && list.docs.length < list.found;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="gap-3 sm:max-w-lg" data-testid="linked-dialog">
        <DialogHeader className="border-b-0 pb-0">
          <DialogTitle className="text-lg">Linked files</DialogTitle>
          <DialogDescription>{title || "Untitled"}</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input
            type="text"
            autoFocus
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search linked files…"
            aria-label="Search linked files"
            className="w-full rounded-md border bg-background py-2 pr-3 pl-8 text-sm outline-none focus:ring-1 focus:ring-ring"
          />
        </div>
        <div className="flex gap-1" role="group" aria-label="Which way the link goes">
          {(["to", "from"] as const).map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={side === s}
              onClick={() => setSide(s)}
              className={cn("rounded-md px-2.5 py-1 text-sm", side === s ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted")}
            >
              {s === "to" ? "Links to" : "Linked from"} <span className="tabular-nums text-muted-foreground">{counts[s].toLocaleString()}</span>
            </button>
          ))}
        </div>
        <ul
          className="-mx-2 h-[50vh] overflow-y-auto"
          onScroll={(e) => {
            const { scrollTop, clientHeight, scrollHeight } = e.currentTarget;
            if (more && !busy.current && scrollTop + clientHeight > scrollHeight - 400) void load(list.docs.length);
          }}
        >
          {list?.docs.map((doc) => (
            <li key={doc.id}>
              <button
                type="button"
                onClick={(e) => {
                  onOpenDoc(doc.id, doc.title, intentFromClick(e));
                  onClose();
                }}
                className="flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left hover:bg-muted"
              >
                <Direction doc={doc} />
                <span className="min-w-0 truncate">{doc.title || "Untitled"}</span>
                <span className="ml-auto max-w-[45%] shrink-0 truncate text-xs text-muted-foreground">{folderOf(doc.path ?? "")}</span>
              </button>
            </li>
          ))}
          {failed ? (
            <li className="px-2.5 py-2 text-muted-foreground">
              Couldn&rsquo;t load these.{" "}
              <button type="button" className="underline" onClick={() => void load(list?.docs.length ?? 0)}>
                Try again
              </button>
            </li>
          ) : list?.found === 0 ? (
            <li className="px-2.5 py-2 text-muted-foreground">{search ? "No linked file has that in its name." : "None."}</li>
          ) : (
            (!list || more) && (
              <li className="px-2.5 py-2">
                <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Loading" />
              </li>
            )
          )}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// The other version: linked files marked where they are in the list. Like
// active-doc.ts, each row asks only about itself, so the tree is not redrawn.

let marked: ReadonlyMap<string, LinkedDoc> = new Map();
const listeners = new Set<() => void>();
function mark(next: ReadonlyMap<string, LinkedDoc>): void {
  marked = next;
  for (const fn of listeners) fn();
}
function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

function MarkLinkedOf({ docId }: { docId: string }) {
  const linked = useLinked(docId, 1000);
  useEffect(() => {
    mark(new Map(linked?.docs.map((d) => [d.id, d])));
    return () => mark(new Map());
  }, [linked]);
  return null;
}

/** Keeps the marks right for the open document. */
export function MarkLinked() {
  const docId = useActiveDocId();
  return docId ? <MarkLinkedOf docId={docId} /> : null;
}

/** Hands a row its link with the open document, if it has one. */
export function IfLinked({ docId, children }: { docId: string; children: (linked: LinkedDoc | null) => ReactNode }) {
  return children(useSyncExternalStore(subscribe, () => marked.get(docId) ?? null, () => null));
}

export function LinkedMark({ doc }: { doc: LinkedDoc }) {
  return <Direction doc={doc} className="mr-2 group-hover:hidden" />;
}

/** On a shut folder: how many of the files in it are linked. */
export function LinkedInside({ docIds }: { docIds: readonly string[] }) {
  const count = useSyncExternalStore(subscribe, () => docIds.reduce((n, id) => n + (marked.has(id) ? 1 : 0), 0), () => 0);
  if (count === 0) return null;
  return <span className="mr-1 shrink-0 rounded-full bg-primary/50 px-1.5 text-[11px] leading-4 text-foreground dark:bg-primary/20">{count} linked</span>;
}
