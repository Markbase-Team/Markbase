"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { File, Film } from "lucide-react";
import { docAssetsPath, isVideoTarget, videoPlayerAttrs } from "@markbase/shared/docs";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@markbase/ui/dialog";
import { useDocAnswer } from "./use-doc-answer";

/** A picture, video or other file of the vault that a document shows. */
export interface DocMedia {
  path: string;
  name: string;
  url: string;
  kind: "image" | "video" | "file";
}

type Answer = { assets: { path: string; sha256: string; content_type: string | null; url: string | null }[] };

/** A signed URL works for an hour. A new one comes with each answer, and using it downloads the picture again, so one is kept for half that. */
const KEEP_MS = 30 * 60_000;

function kindOf(path: string, type: string | null): DocMedia["kind"] {
  if (type?.startsWith("image/")) return "image";
  return type?.startsWith("video/") || isVideoTarget(path) ? "video" : "file";
}

/** The media a document shows, asked again when it changes. */
export function useDocMedia(docId: string): { media: DocMedia[]; /** For a URL that no longer works. */ renew: () => void } {
  const { answer, ask } = useDocAnswer<Answer>(docId, docAssetsPath(docId));
  const kept = useRef(new Map<string, { url: string; at: number }>());
  const media = useMemo(
    () =>
      (answer?.assets ?? []).flatMap(({ path, sha256, content_type, url }) => {
        if (!url) return [];
        const key = `${sha256} ${path}`;
        const had = kept.current.get(key);
        const use = had && Date.now() - had.at < KEEP_MS ? had : { url, at: Date.now() };
        kept.current.set(key, use);
        return [{ path, name: path.slice(path.lastIndexOf("/") + 1), url: use.url, kind: kindOf(path, content_type) }];
      }),
    [answer],
  );
  return {
    media,
    renew: () => {
      kept.current.clear();
      void ask();
    },
  };
}

/** What stands beside a file's name: the picture itself, small, or an icon. As wide as a link's arrow, so the names line up. */
export function MediaThumb({ item }: { item: DocMedia }) {
  if (item.kind === "image") {
    // eslint-disable-next-line @next/next/no-img-element -- a signed URL, which next/image cannot fetch
    return <img src={item.url} alt="" loading="lazy" className="-mx-0.5 size-4.5 shrink-0 rounded-[3px] border bg-muted object-cover" />;
  }
  const Icon = item.kind === "video" ? Film : File;
  return (
    <span className="-mx-0.5 flex size-4.5 shrink-0 items-center justify-center text-muted-foreground">
      <Icon className="size-3.5" aria-hidden />
    </span>
  );
}

/** The document's own player, whose attributes are HTML's, not React's. */
function Player({ item, onError }: { item: DocMedia; onError: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const { url, name } = item;
  useEffect(() => {
    for (const [attr, value] of videoPlayerAttrs({ src: url, alt: name })) video.current!.setAttribute(attr, value === true ? "" : value);
  }, [url, name]);
  return (
    <div className="[&>video]:max-h-[75dvh] [&>video]:max-w-full [&>video]:rounded-md [&>video]:bg-black">
      <video ref={video} onError={onError} />
    </div>
  );
}

/** One picture or video, large. */
export function MediaPreview({ item, onBroken, onClose }: { item: DocMedia; onBroken: () => void; onClose: () => void }) {
  // Once: a file that is gone stays broken however often it is asked for.
  const [retried, setRetried] = useState(false);
  const onError = () => {
    if (retried) return;
    setRetried(true);
    onBroken();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="w-max min-w-72 gap-3 sm:max-w-[min(90vw,72rem)]" data-testid="media-preview">
        <DialogHeader className="border-b-0 pb-0">
          <DialogTitle className="truncate text-base">{item.name}</DialogTitle>
          <DialogDescription className="sr-only">{item.path}</DialogDescription>
        </DialogHeader>
        {item.kind === "video" ? (
          <Player item={item} onError={onError} />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- a signed URL, which next/image cannot fetch
          <img src={item.url} alt={item.name} onError={onError} className="mx-auto max-h-[75dvh] max-w-full rounded-md object-contain" />
        )}
      </DialogContent>
    </Dialog>
  );
}
