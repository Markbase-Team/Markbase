"use client";

// Media in a document, browser side (roadmap A6).
//
// The document's markdown only ever says `![d](assets/diagram.png)` — that's what
// keeps a vault readable in Obsidian, in git, and offline. But a browser can't
// render a vault-relative path; it would resolve against the page URL and 404.
//
// So this hook owns the mapping. It asks the one route to a document's images
// (`docAssetsPath`) which files the document shows and a URL for each, hands
// back a LENS that swaps paths for those URLs on the way into the editor and
// back again on the way out, and an `upload` for pasted/dropped files. The lens
// is what keeps Y.Text-is-truth honest: storage never sees a URL, the editor
// never sees a path.
//
// Every reader asks the same thing, the owner included: who may see which file
// is the route's to decide, so the editor has no owner, member or guest case of
// its own. The request goes through `useDocFetch`, which carries a guest's
// share token, and through the API client, which the desktop app routes to its
// main process; an <img> pointed straight at the route could do neither.

import { api } from "@markbase/shared/api-client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { docAssetsPath, imageRefs, isExternalRef, isImageTarget, isSignedAssetUrl, isVideoTarget, MediaRegistry, uploadAssetFile, type AssetUploadPorts, type MarkdownLens } from "@markbase/shared/docs";
import { useLatest } from "@markbase/ui/latest-ref";
import { useDocFetch } from "./doc-client";
import { toastNotice, toastRefusal } from "./limit-toast";
import { docGet } from "./doc-get";
import { isLocalDocId } from "./local-file-crdt";
import { useDocText } from "./use-doc-text";

/** A large file goes to storage on a signed URL: this page's own fetch, with no credentials of ours. */
const UPLOAD_PORTS: AssetUploadPorts = {
  api: (path, init) => api.request(path, init),
  storage: (url, init) => fetch(url, init),
};

/**
 * How long to wait before each new ask about an image the text names and the
 * list did not have. An agent that saves a picture in the folder and links it
 * changes the text at once, and the file follows when the sync daemon has sent
 * it. The waits grow, and end: a name that no file has stays broken.
 */
const LATE_IMAGE_MS = [1_000, 3_000, 6_000, 12_000, 25_000, 50_000];

/** The vault files a text shows as images, as it writes them: one string, so that it can be compared. */
function imagesNamed(markdown: string): string {
  const targets = imageRefs(markdown).map((r) => r.target).filter((t) => t && !isExternalRef(t));
  return JSON.stringify([...new Set(targets)].sort());
}

interface AssetResponse {
  assets?: Array<{ path: string; url: string | null; targets?: string[] }>;
}

export interface VaultMedia {
  /** Pass to useCrdtSync so the editor shows images instead of dead paths. */
  lens: MarkdownLens;
  /**
   * Upload a file and return the URL to insert in the editor. The editor holds
   * URLs; the lens turns them back into `assets/…` paths before they reach the
   * CRDT — so what we insert here never lands in storage verbatim. Null when
   * nothing was uploaded, and the person has been told why.
   */
  upload: (file: File) => Promise<string | null>;
  /** Is this `src` a file of another document, which this one has to `copyIn` to keep? */
  isForeign: (src: string) => boolean;
  /** Upload another document's file into this one's vault, and return the URL to show, as `upload` does. */
  copyIn: (src: string, name: string | null) => Promise<string | null>;
  /**
   * Is this editor `src` a video? Asked of the registry, because a signed URL
   * names the stored object by its hash and carries no extension.
   */
  isVideo: (src: string) => boolean;
  /** True once the document's images are known. */
  ready: boolean;
  /**
   * Bumps whenever the registry learns about an asset. The list arrives AFTER
   * the editor first derives its content, so without a signal to re-derive,
   * images stay stuck as unresolved paths — the lens is right and the timing is
   * wrong. Callers re-derive when this changes.
   */
  version: number;
}

/** A name for a copied file: its description, which for a pasted one is its file name, with the type's extension. */
function fileNameFor(name: string | null, type: string): string {
  if (name && (isImageTarget(name) || isVideoTarget(name))) return name;
  const ext = { "image/jpeg": "jpg", "image/svg+xml": "svg", "video/quicktime": "mov" }[type] ?? type.split("/")[1] ?? "png";
  return `${name || "image"}.${ext}`;
}

/**
 * `docId` is the document whose images to show; a local file has no server copy
 * to ask about, so nothing is asked and its paths stay as written. `vaultId` is
 * where an upload goes, and may be null while the document loads (or for a
 * guest, who cannot upload).
 */
export function useVaultMedia(vaultId: string | null, docId: string): VaultMedia {
  const askDoc = isLocalDocId(docId) ? null : docId;
  // Carries a guest's share token. Through a ref: a guest naming themself
  // changes the function, and that must not re-fetch the list.
  const docFetchRef = useLatest(useDocFetch());
  // One registry per document, and the SAME one for that document's whole
  // life: a freshly pasted image must resolve immediately, so `upload` adds to
  // the object the lens is already reading. Reset during render, keyed on the
  // document, so switching documents never shows one document's images in
  // another's place.
  const [registry, setRegistry] = useState(() => new MediaRegistry());
  const [registryDoc, setRegistryDoc] = useState(docId);
  if (registryDoc !== docId) {
    setRegistryDoc(docId);
    setRegistry(new MediaRegistry());
  }
  const [ready, setReady] = useState(false);
  const [version, setVersion] = useState(0);
  // The lens closes over the registry, so it must not be rebuilt on every render —
  // EditorBinding holds the one it was given.
  const lens = useMemo(() => registry.lens(), [registry]);
  const registryRef = useLatest(registry);

  /** Ask which images the document shows, and add the ones not known yet. */
  const ask = useCallback(
    async (doc: string, cancelled: () => boolean): Promise<void> => {
      try {
        const body = await docGet<AssetResponse>(docFetchRef.current, docAssetsPath(doc));
        if (cancelled()) return;
        const known = registryRef.current;
        let added = 0;
        for (const a of body.assets ?? []) {
          if (!a.url) continue;
          // Each target as the text writes it, which is what the lens is handed
          // and what it must hand back; the vault path for an older answer.
          for (const path of a.targets?.length ? a.targets : [a.path]) {
            // One that shows already keeps its URL: each answer signs a new one,
            // which would load the picture again and start a playing video over.
            if (known.urlForPath(path) !== null) continue;
            known.add({ path, url: a.url });
            added++;
          }
        }
        if (added > 0) setVersion((v) => v + 1); // tell the editor to re-resolve
      } catch {
        // Offline or refused: images render as broken rather than the document
        // failing to open. The paths are intact and resolve on a later ask.
      }
    },
    [registryRef, docFetchRef]
  );

  useEffect(() => {
    if (!askDoc) return;
    let cancelled = false;
    void (async () => {
      // Async, not synchronous: see the note in use-doc-comments.
      setReady(false);
      await ask(askDoc, () => cancelled);
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [askDoc, ask]);

  // The list above is from when the document opened. An image that an agent or
  // another person adds after that is asked for when the text names it.
  const named = useDocText(askDoc, imagesNamed);
  useEffect(() => {
    if (!askDoc || !ready || named === null) return;
    const targets = JSON.parse(named) as string[];
    const missing = (): boolean => targets.some((t) => registryRef.current.urlForPath(t) === null);
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waitFor = (turn: number): void => {
      if (turn >= LATE_IMAGE_MS.length || !missing()) return;
      timer = setTimeout(() => {
        void ask(askDoc, () => cancelled).then(() => {
          if (!cancelled) waitFor(turn + 1);
        });
      }, LATE_IMAGE_MS[turn]);
    };
    waitFor(0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [askDoc, ready, named, ask, registryRef]);

  const upload = useCallback(
    async (file: File): Promise<string | null> => {
      if (!vaultId) return null;
      const result = await uploadAssetFile(UPLOAD_PORTS, { vaultId, docId, name: file.name, data: file }).catch(
        () => ({ ok: false as const, reason: `Couldn't upload ${file.name}. Check your connection and try again.` })
      );
      if (!result.ok) {
        toastRefusal(result.reason);
        return null;
      }
      toastNotice("storage", result.notice);
      const asset = result.asset;
      if (!asset?.url) {
        toast.error(`Couldn't show ${file.name}. Try again.`);
        return null;
      }
      // Register before the URL reaches the editor, or the lens won't know how to
      // turn it back into a path and the reference would be stored as a URL.
      registryRef.current.add({ path: asset.path, url: asset.url });
      setVersion((v) => v + 1);
      return asset.url;
    },
    [vaultId, docId, registryRef]
  );

  const isForeign = useCallback(
    (src: string) => isSignedAssetUrl(src) && registryRef.current.pathForUrl(src) === null,
    [registryRef]
  );

  // A copy, even in one vault: the file may be someone else's, or in a folder
  // this document's readers cannot see.
  const copyIn = useCallback(
    async (src: string, name: string | null): Promise<string | null> => {
      const data = vaultId
        ? await fetch(src).then((res) => (res.ok ? res.blob() : null), () => null)
        : null;
      if (!data) {
        toast.error(`Couldn't copy ${name || "an image"} here. Copy it again from the other document.`);
        return null;
      }
      return upload(new File([data], fileNameFor(name, data.type), { type: data.type }));
    },
    [vaultId, upload]
  );

  const isVideo = useCallback((src: string) => registryRef.current.isVideo(src), [registryRef]);

  return { lens, upload, isForeign, copyIn, isVideo, ready, version };
}
