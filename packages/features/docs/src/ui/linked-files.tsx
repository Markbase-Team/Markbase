"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, ChevronRight, Loader2, Search } from "lucide-react";
import { api } from "@markbase/shared/api-client";
import type { LinkedDoc, LinkedDocs } from "@markbase/shared/docs/doc-links";
import { folderOf } from "@markbase/shared/folders";
import { fileKindNamed } from "@markbase/shared/docs/office-file";
import { intentFromClick, type OpenIntent } from "@markbase/shared/docs/workspace-tabs";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@markbase/ui/dialog";
import { cn } from "@markbase/ui/utils";
import { MediaIcon, MediaPreview, useDocMedia, type DocMedia } from "./doc-media";
import { readLocalJson, removeLocal, writeLocalJson } from "./local-store";
import { useDocAnswer } from "./use-doc-answer";

/** The section under the open file never lists more than this. */
const SHOWN = 5;
/** Of those, how many are kept for the file's media when its links would fill them all. */
const SHOWN_MEDIA = 2;
/** The window's list asks for this many at a time. */
const PAGE = 50;

type OpenDoc = (docId: string, title: string | undefined, intent: OpenIntent) => void;

function ask(docId: string, query: Record<string, string | number>): Promise<LinkedDocs> {
  const params = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]));
  return api.json<LinkedDocs>(`/api/v1/docs/${encodeURIComponent(docId)}/linked?${params}`, { cache: "no-store" });
}

function Direction({ doc }: { doc: LinkedDoc }) {
  const [Icon, says] =
    doc.to && doc.from ? [ArrowLeftRight, "Linked both ways"] : doc.to ? [ArrowUpRight, "This file links to it"] : [ArrowDownLeft, "It links to this file"];
  return (
    <span title={says} className="shrink-0 text-muted-foreground">
      <Icon className="size-3.5" aria-hidden />
      <span className="sr-only">{says}</span>
    </span>
  );
}

/** A picture or video opens large here; any other file in the browser, on its own. */
function MediaRow({ item, className, onShow }: { item: DocMedia; className: string; onShow: (item: DocMedia) => void }) {
  const inside = (
    <>
      <MediaIcon kind={item.kind} />
      <span className="min-w-0 flex-1 truncate">{item.name}</span>
    </>
  );
  return item.kind === "file" ? (
    <a href={item.url} target="_blank" rel="noreferrer" title={item.path} className={className}>
      {inside}
    </a>
  ) : (
    <button type="button" title={item.path} onClick={() => onShow(item)} className={className}>
      {inside}
    </button>
  );
}

const FOLDED_KEY = "mb:linkedFilesFolded";

/** The open file's linked files and the media in it, directly under it in the sidebar. */
export function LinkedSection({ docId, title, left, onOpenDoc }: { docId: string; title: string; /** Where the file's title starts, which this lines up with. */ left: number; onOpenDoc: OpenDoc }) {
  const { answer: linked } = useDocAnswer<LinkedDocs>(docId, `linked?most=${SHOWN + 1}`, true, 0, true);
  const { media: shown, renew } = useDocMedia(docId);
  // The file a document is (a PDF, a Word document) is the page that is open, not something it links to.
  const media = fileKindNamed(title) ? shown.filter((m) => !fileKindNamed(m.path)) : shown;
  const [preview, setPreview] = useState<string | null>(null);
  const [folded, setFolded] = useState(() => readLocalJson(FOLDED_KEY) === true);
  const [all, setAll] = useState(false);
  const section = useRef<HTMLLIElement>(null);
  const links = linked?.total ?? 0;
  const total = links + media.length;
  const there = total > 0;
  // Under a file at the bottom of the list it would open out of sight.
  useEffect(() => {
    if (there) section.current?.scrollIntoView?.({ block: "nearest" });
  }, [there]);
  if (!there) return null;
  // One more than the usual five takes the room "See all" would.
  const room = total > SHOWN + 1 ? SHOWN : total;
  const docs = linked?.docs.slice(0, total > room ? room - Math.min(media.length, SHOWN_MEDIA) : links) ?? [];
  const files = media.slice(0, room - docs.length);
  // By path, so a renewed URL reaches it.
  const previewed = media.find((m) => m.path === preview);
  const row = "flex h-7 w-full items-center gap-1.5 rounded-sm px-1.5 text-left text-[13px] text-foreground/80 hover:bg-muted";
  return (
    <li ref={section} className="mb-2 list-none pt-0.5 pr-1" style={{ paddingLeft: `${left}px` }} data-testid="linked-files">
      {/* A thin line of its own, so the links do not read as files of the folder. */}
      <div className="border-l pl-1.5">
        <button
          type="button"
          aria-expanded={!folded}
          onClick={() => {
            setFolded(!folded);
            if (folded) removeLocal(FOLDED_KEY);
            else writeLocalJson(FOLDED_KEY, true);
          }}
          className="flex h-6 w-full items-center gap-1 rounded-sm px-1.5 text-left text-xs text-muted-foreground hover:bg-muted"
        >
          <span>Linked files</span>
          <span className="tabular-nums">{total.toLocaleString()}</span>
          <ChevronRight className={cn("size-3 shrink-0 transition-transform", !folded && "rotate-90")} aria-hidden />
        </button>
        {!folded && (
          <ul>
            {docs.map((doc) => (
              <li key={doc.id}>
                <button
                  type="button"
                  title={doc.path ?? undefined}
                  onClick={(e) => onOpenDoc(doc.id, doc.title, intentFromClick(e))}
                  className={row}
                >
                  <Direction doc={doc} />
                  <span className="min-w-0 flex-1 truncate">{doc.title || "Untitled"}</span>
                </button>
              </li>
            ))}
            {files.map((item) => (
              <li key={item.path}>
                <MediaRow item={item} className={row} onShow={(m) => setPreview(m.path)} />
              </li>
            ))}
            {total > room && (
              <li>
                <button
                  type="button"
                  onClick={() => setAll(true)}
                  className="flex h-7 w-full items-center rounded-sm px-1.5 text-left text-[13px] font-medium hover:bg-muted"
                >
                  See all {total.toLocaleString()}
                </button>
              </li>
            )}
          </ul>
        )}
      </div>
      {all && (
        <LinkedDialog
          docId={docId}
          title={title}
          counts={{ to: linked?.to ?? 0, from: linked?.from ?? 0, media: media.length }}
          media={media}
          onOpenDoc={onOpenDoc}
          onShow={(m) => setPreview(m.path)}
          onClose={() => setAll(false)}
        />
      )}
      {previewed && <MediaPreview item={previewed} onBroken={renew} onClose={() => setPreview(null)} />}
    </li>
  );
}

const SIDES = { to: "Links to", from: "Linked from", media: "Media" };
type Side = keyof typeof SIDES;

/** Every linked file of a document: searchable, by which way the link goes, fetched as it is scrolled. Its media has a list of its own. */
function LinkedDialog({
  docId,
  title,
  counts,
  media,
  onOpenDoc,
  onShow,
  onClose,
}: {
  docId: string;
  title: string;
  counts: Record<Side, number>;
  media: DocMedia[];
  onOpenDoc: OpenDoc;
  onShow: (item: DocMedia) => void;
  onClose: () => void;
}) {
  const sides = (["to", "from", "media"] as const).filter((s) => s !== "media" || counts.media > 0);
  // It opens only when there is something to list.
  const [side, setSide] = useState<Side>(sides.find((s) => counts[s] > 0)!);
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
    if (side === "media") return;
    const wait = setTimeout(() => void load(0), search ? 150 : 0);
    return () => clearTimeout(wait);
  }, [load, search, side]);

  const row = "flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left hover:bg-muted";
  const pictures = media.filter((m) => m.path.toLowerCase().includes(search.trim().toLowerCase()));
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
          {sides.map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={side === s}
              onClick={() => setSide(s)}
              className={cn("rounded-md px-2.5 py-1 text-sm", side === s ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted")}
            >
              {SIDES[s]} <span className="tabular-nums text-muted-foreground">{counts[s].toLocaleString()}</span>
            </button>
          ))}
        </div>
        {side === "media" ? (
          <ul className="-mx-2 h-[50vh] overflow-y-auto">
            {pictures.map((item) => (
              <li key={item.path}>
                <MediaRow
                  item={item}
                  className={row}
                  onShow={(m) => {
                    onShow(m);
                    onClose();
                  }}
                />
              </li>
            ))}
            {pictures.length === 0 && <li className="px-2.5 py-2 text-muted-foreground">No media has that in its name.</li>}
          </ul>
        ) : (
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
                  className={row}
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
        )}
      </DialogContent>
    </Dialog>
  );
}
