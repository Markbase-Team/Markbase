"use client";

import { Download } from "lucide-react";
import { Component, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { docAssetsPath, saveDocFile, splitFrontmatter, type FileKind } from "@markbase/shared/docs";
import { isDesktopApp } from "@markbase/shared/host";
import { FREE_LIMITS } from "@markbase/shared/limits";
import { Button } from "@markbase/ui/button";
import { FileBroken, FileOpening } from "./file-opening";
import { FileSaver, type OpenFile, type Saving } from "./file-saver";
import { toastNotice } from "./limit-toast";
import { readOfficeFile } from "./read-office";
import { useDocAnswer } from "./use-doc-answer";
import { UPLOAD_PORTS } from "./use-vault-media";

// A Word document or a deck (@markbase/shared/docs/office-file) across its whole
// tab, in an editor that changes the file itself. The editor is loaded when the
// first one is opened.

export interface FileEditorProps {
  bytes: Uint8Array;
  name: string;
  editable: boolean;
  /** Once, when the file is there as the vault has it, or already `changed`. */
  onOpen: (file: OpenFile, changed: boolean) => void;
  /** Something happened after that, which may have changed the file. */
  onChange: () => void;
}

const EDITORS = { docx: lazy(() => import("./word-editor")), pptx: lazy(() => import("./slides-editor")) };

interface Asset {
  path: string;
  url: string | null;
  sha256: string;
}

/** The copy on screen. */
interface Copy {
  sha256: string;
  bytes: Uint8Array<ArrayBuffer>;
}

/** When to read the text of a file that was just opened: after its pages are drawn. */
const TEXT_MS = 3_000;

/** Does its document say what the file does? One that is too long says only the start of it. */
const saysTheSame = (text: string, file: string): boolean => {
  const has = splitFrontmatter(text).body.trim();
  return has === file.trim() || (has.length >= FREE_LIMITS.documentCharacters - 2_000 && file.trim().startsWith(has));
};

/** Hand the person a file to keep. */
function saveAs(name: string, bytes: Uint8Array<ArrayBuffer>): void {
  const at = URL.createObjectURL(new Blob([bytes]));
  Object.assign(document.createElement("a"), { href: at, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(at), 60_000);
}

/** An editor that fails, or does not load, takes only its own tab with it. */
class EditorGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render() {
    return this.state.failed ? <FileBroken /> : this.props.children;
  }
}

/** How often to look whether someone else saved the file. */
const LOOK_MS = 30_000;

export function OfficeDoc({ docId, kind, path, title, text, editable, lead, actions }: {
  docId: string;
  kind: Exclude<FileKind, "pdf">;
  /** From the vault's root: `/assets/Plan.docx`. */
  path: string;
  title: string;
  /** What its document says is in it. */
  text: string;
  editable: boolean;
  lead?: ReactNode;
  actions?: ReactNode;
}) {
  const [look, setLook] = useState(0);
  const { answer, failed } = useDocAnswer<{ assets: Asset[] }>(docId, docAssetsPath(docId), true, look);
  const there = answer?.assets.find((a) => `/${a.path}` === path && a.url) ?? null;
  const [copy, setCopy] = useState<Copy | null>(null);
  const [broken, setBroken] = useState(false);
  const [saving, setSaving] = useState<Saving>({ state: "saved" });
  const saver = useRef<FileSaver | null>(null);
  const open = useRef<OpenFile | null>(null);
  const loading = useRef<string | null>(null);

  const fetchCopy = useCallback(async (asset: Asset) => {
    if (loading.current === asset.sha256) return;
    loading.current = asset.sha256;
    try {
      const res = await fetch(asset.url!);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      // Typing began while it was on its way: then it is for the person to choose.
      if (saver.current?.unsaved && saver.current.saving.state !== "newer") return;
      open.current = null;
      saver.current = null;
      setSaving({ state: "saved" });
      setBroken(false);
      setCopy({ sha256: asset.sha256, bytes });
    } catch (e) {
      console.error("[file] open:", e);
      setBroken(true);
    } finally {
      loading.current = null;
    }
  }, []);

  // The first copy, and later a newer one that someone else saved, unless there are changes here it would take away.
  useEffect(() => {
    if (!there) return;
    const mine = saver.current?.base ?? copy?.sha256;
    if (there.sha256 === mine || saver.current?.unsaved || saver.current?.saving.state === "saving") return;
    void fetchCopy(there);
  }, [there, copy, fetchCopy]);

  useEffect(() => {
    const again = () => {
      saver.current?.retry();
      if (document.visibilityState === "visible") setLook((n) => n + 1);
    };
    const every = setInterval(again, LOOK_MS);
    window.addEventListener("focus", again);
    window.addEventListener("online", again);
    return () => {
      clearInterval(every);
      window.removeEventListener("focus", again);
      window.removeEventListener("online", again);
    };
  }, []);

  const send = useCallback(
    async (bytes: Uint8Array<ArrayBuffer>, base: string) => {
      const data = new Blob([bytes]);
      const { markdown } = await readOfficeFile(new File([data], `${title}.${kind}`));
      const sent = await saveDocFile(UPLOAD_PORTS, { docId, name: title, data, base, text: markdown });
      if (sent.ok) toastNotice("storage", sent.notice);
      return sent;
    },
    [docId, kind, title]
  );

  const onOpen = (file: OpenFile, changed: boolean) => {
    open.current = file;
    if (!editable || !copy) return;
    saver.current = new FileSaver(copy.sha256, send, setSaving);
    saver.current.opened(file, changed);
  };

  // A file changed outside Markbase (in Word, in a synced folder) comes without its text, which whoever opens it next brings along.
  const said = useRef(text);
  useEffect(() => {
    if (!copy || !editable) return;
    const timer = setTimeout(async () => {
      const { markdown } = await readOfficeFile(new File([copy.bytes], `${title}.${kind}`)).catch(() => ({ markdown: null }));
      if (markdown === null || saysTheSame(said.current, markdown) || saver.current?.base !== copy.sha256 || saver.current.unsaved) return;
      await send(copy.bytes, copy.sha256).catch(() => null);
    }, TEXT_MS);
    return () => clearTimeout(timer);
  }, [copy, editable, kind, title, send]);

  // Saved when the person looks away, and when the tab is left: the editor is still there when this runs.
  useLayoutEffect(() => {
    const now = () => void saver.current?.save();
    const hidden = () => document.visibilityState === "hidden" && now();
    // The desktop's window would not close, and not say why.
    const stay = (e: BeforeUnloadEvent) => void (!isDesktopApp() && saver.current?.unsaved && e.preventDefault());
    window.addEventListener("blur", now);
    window.addEventListener("beforeunload", stay);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("blur", now);
      window.removeEventListener("beforeunload", stay);
      document.removeEventListener("visibilitychange", hidden);
      void saver.current?.close().then((lost) => {
        if (!lost) return;
        toast.error(`Your last changes to ${title} are not saved. ${lost.reason}`, { duration: Infinity, closeButton: true, action: { label: "Download my copy", onClick: () => saveAs(title, lost.bytes) } });
      });
    };
  }, [title]);

  const download = async () => {
    const bytes = (await open.current?.bytes()) ?? copy?.bytes;
    if (!bytes) return void toast.error(`Couldn't download ${title}. Open it again and try once more.`);
    saveAs(title, bytes);
  };

  const Editor = EDITORS[kind];
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-testid="office-doc">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b bg-background px-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {lead}
          {editable && copy && <SavingNote saving={saving} onAgain={() => void saver.current?.save()} />}
        </div>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Download" title="Download" onClick={() => void download()} disabled={!copy}>
          <Download />
        </Button>
        {actions}
      </div>
      {saving.state === "newer" && (
        <NewerCopy
          onTheirs={() => there && void fetchCopy(there)}
          onMine={() => there && void saver.current?.keepMine(there.sha256)}
          ready={there !== null && there.sha256 !== saver.current?.base}
          onLook={() => setLook((n) => n + 1)}
        />
      )}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {copy ? (
          <EditorGuard key={copy.sha256}>
            <Suspense fallback={<FileOpening />}>
              <Editor bytes={copy.bytes} name={title} editable={editable} onOpen={onOpen} onChange={() => saver.current?.touched()} />
            </Suspense>
          </EditorGuard>
        ) : broken || failed || (answer && !there) ? (
          <FileBroken />
        ) : (
          <FileOpening />
        )}
      </div>
    </div>
  );
}

function SavingNote({ saving, onAgain }: { saving: Saving; onAgain: () => void }) {
  if (saving.state === "newer") return null;
  return (
    <span role="status" className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
      <span className="truncate">{saving.state === "saved" ? "Saved" : saving.state === "saving" ? "Saving…" : saving.reason}</span>
      {saving.state === "failed" && (
        <Button type="button" variant="ghost" size="xs" onClick={onAgain}>
          Try again
        </Button>
      )}
    </span>
  );
}

/** Someone else saved this file while it was being changed here. One of the two goes, and the person says which. */
function NewerCopy({ ready, onLook, onTheirs, onMine }: { ready: boolean; onLook: () => void; onTheirs: () => void; onMine: () => void }) {
  useEffect(onLook, []);
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 border-b bg-muted px-3 py-2 text-sm">
      <span className="min-w-0 flex-1">This file was changed somewhere else while you were editing it, so your changes are not saved. To keep both, download yours first.</span>
      <Button type="button" variant="outline" size="sm" disabled={!ready} onClick={onTheirs}>
        Open the newer one
      </Button>
      <Button type="button" variant="outline" size="sm" disabled={!ready} onClick={onMine}>
        Replace it with mine
      </Button>
    </div>
  );
}
