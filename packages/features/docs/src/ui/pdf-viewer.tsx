"use client";

import "pdfjs-dist/web/pdf_viewer.css";
import { ChevronDown, ChevronUp, Download, Maximize, Minus, MoveHorizontal, Plus, Search, X } from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { EventBus, PDFViewer as Pages } from "pdfjs-dist/web/pdf_viewer.mjs";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@markbase/ui/button";
import { FileBroken, FileOpening } from "./file-opening";
import { loadPdfjs, loadPdfViewer, pdfCmaps, pdfDecoders } from "./pdfjs";

// A PDF across the whole tab, in pdf.js's own viewer: it draws pages as they
// come near, lays their words over them to select, and follows their links.
// The bar above it is ours.

/** How wide a page is shown, where it is not a zoom somebody chose: as wide as the tab up to a readable size, the whole width, a whole page. */
type Fit = "auto" | "page-width" | "page-fit";

/** What is asked of pdf.js's find. An empty `type` starts over, and "again" goes to the next. */
type Find = { type: "" | "again"; back?: boolean };

interface Open {
  pages: Pages;
  bus: EventBus;
}

/** A page keeps its place by these keys only where the PDF is what is being used. */
const ZOOM_KEYS: Record<string, "in" | "out" | "fit"> = { "=": "in", "+": "in", "-": "out", "0": "fit" };

export default function PdfViewer({ url, name, lead, actions }: { url: string; /** What a download is called. */ name: string; /** At the left of the bar. */ lead?: ReactNode; /** At its right. */ actions?: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const open = useRef<Open | null>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [broken, setBroken] = useState(false);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState<number | null>(null);
  const fit = useRef<Fit | null>("auto");

  useEffect(() => {
    let gone = false;
    const undo: (() => void)[] = [];
    void (async () => {
      const pdfjs = await loadPdfjs();
      const { EventBus, PDFFindController, PDFLinkService, PDFViewer } = await loadPdfViewer();
      if (gone) return;
      const task = pdfjs.getDocument({ url, cMapUrl: pdfCmaps(), cMapPacked: true, wasmUrl: pdfDecoders() });
      undo.push(() => void task.destroy());
      const opened = await task.promise;
      if (gone) return;

      const container = scroller.current!;
      const bus = new EventBus();
      const links = new PDFLinkService({ eventBus: bus, externalLinkTarget: 2 /* a new tab */ });
      const stop = new AbortController();
      const pages = new PDFViewer({
        container,
        eventBus: bus,
        linkService: links,
        findController: new PDFFindController({ eventBus: bus, linkService: links }),
        annotationMode: pdfjs.AnnotationMode.ENABLE, // links work, and a form is shown as it was filled in
        annotationEditorMode: pdfjs.AnnotationEditorType.DISABLE,
        removePageBorders: true,
        // @ts-expect-error Taken by the viewer, and missing from its types.
        abortSignal: stop.signal,
      });
      links.setViewer(pages);
      undo.push(() => {
        open.current = null;
        stop.abort();
        pages.setDocument(null as unknown as PDFDocumentProxy);
        links.setDocument(null);
      });
      // Measured again when the tab changes size, and when one that opened behind another is first shown.
      const refit = () => {
        if (fit.current && container.clientWidth > 0 && pages.pagesCount > 0) pages.currentScaleValue = fit.current;
      };
      const sized = new ResizeObserver(refit);
      undo.push(() => sized.disconnect());
      bus.on("pagesinit", () => {
        refit();
        sized.observe(container);
      });
      bus.on("pagechanging", ({ pageNumber }: { pageNumber: number }) => setPage(pageNumber));
      bus.on("scalechanging", ({ scale }: { scale: number }) => setZoom(scale));
      open.current = { pages, bus };
      pages.setDocument(opened);
      links.setDocument(opened);
      setPdf(opened);
      // So that the arrow keys and space turn the pages at once, unless the person is typing elsewhere.
      if (document.activeElement === document.body) container.focus({ preventScroll: true });
    })().catch((e) => {
      if (gone) return;
      console.error("[pdf]", e);
      setBroken(true);
    });
    return () => {
      gone = true;
      for (const end of undo.reverse()) end();
    };
  }, [url]);

  const zoomBy = useCallback((way: "in" | "out", by?: { scaleFactor: number; origin: [number, number] }) => {
    const pages = open.current?.pages;
    if (!pages) return;
    fit.current = null;
    if (by) pages.updateScale(by);
    else if (way === "in") pages.increaseScale();
    else pages.decreaseScale();
  }, []);

  const fitTo = useCallback((to: Fit) => {
    if (!open.current) return;
    fit.current = to;
    open.current.pages.currentScaleValue = to;
  }, []);

  // A pinch on a trackpad arrives as a wheel with Ctrl held. Not through React, whose wheel events cannot be kept from the browser.
  useEffect(() => {
    const el = scroller.current!;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomBy("in", { scaleFactor: Math.exp(-Math.max(-50, Math.min(50, e.deltaY)) / 100), origin: [e.clientX, e.clientY] });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [zoomBy]);

  const [finding, setFinding] = useState(false);
  const findBox = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || !root.current?.offsetParent) return;
      if (e.key.toLowerCase() === "f" && !e.shiftKey) {
        e.preventDefault();
        setFinding(true);
        findBox.current?.select();
      } else if (ZOOM_KEYS[e.key] && root.current.contains(document.activeElement)) {
        e.preventDefault();
        const to = ZOOM_KEYS[e.key];
        if (to === "fit") fitTo("auto");
        else zoomBy(to);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fitTo, zoomBy]);

  const download = async () => {
    try {
      // The bytes that are shown: the address they came from works for an hour.
      const at = URL.createObjectURL(new Blob([(await pdf!.getData()) as Uint8Array<ArrayBuffer>], { type: "application/pdf" }));
      Object.assign(document.createElement("a"), { href: at, download: name }).click();
      setTimeout(() => URL.revokeObjectURL(at), 60_000);
    } catch (e) {
      console.error("[pdf] download:", e);
      toast.error(`Couldn't download ${name}. Open it again and try once more.`);
    }
  };

  return (
    <div ref={root} className="flex min-h-0 min-w-0 flex-1 flex-col @container/pdf" data-testid="pdf-viewer">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b bg-background px-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {lead}
          {pdf && <PageBox key={page} page={page} of={pdf.numPages} onGo={(n) => open.current && (open.current.pages.currentPageNumber = n)} />}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <Tool label="Zoom out" onClick={() => zoomBy("out")} disabled={!pdf}><Minus /></Tool>
          <span className="w-11 text-center text-xs text-muted-foreground tabular-nums @max-[26rem]/pdf:hidden">{zoom ? `${Math.round(zoom * 100)}%` : ""}</span>
          <Tool label="Zoom in" onClick={() => zoomBy("in")} disabled={!pdf}><Plus /></Tool>
          <Tool label="Fit to width" onClick={() => fitTo("page-width")} disabled={!pdf} className="@max-[26rem]/pdf:hidden"><MoveHorizontal /></Tool>
          <Tool label="Fit whole page" onClick={() => fitTo("page-fit")} disabled={!pdf} className="@max-[26rem]/pdf:hidden"><Maximize /></Tool>
        </div>
        <div className="flex min-w-0 flex-1 items-center justify-end gap-0.5">
          <Tool label="Find in this PDF" onClick={() => setFinding((on) => !on)} disabled={!pdf}><Search /></Tool>
          <Tool label="Download" onClick={() => void download()} disabled={!pdf}><Download /></Tool>
          {actions}
        </div>
      </div>
      <div className="relative min-h-0 flex-1 bg-muted-foreground/20">
        {/* pdf.js measures from a box that is placed absolutely, and fills the one inside it. */}
        <div ref={scroller} tabIndex={0} aria-label={name} className="quiet-scrollbar absolute inset-0 overflow-auto outline-none">
          <div className="pdfViewer [&_.page]:shadow-md" />
        </div>
        {broken ? <FileBroken /> : !pdf && <FileOpening />}
        {finding && pdf && open.current && <FindBar box={findBox} bus={open.current.bus} onClose={() => { setFinding(false); scroller.current?.focus({ preventScroll: true }); }} />}
      </div>
    </div>
  );
}

function Tool({ label, className, ...rest }: { label: string; onClick: () => void; disabled?: boolean; className?: string; children: ReactNode }) {
  return <Button type="button" variant="ghost" size="icon-sm" aria-label={label} title={label} className={className} {...rest} />;
}

/** The page in view, which can be typed over to go to another. */
function PageBox({ page, of, onGo }: { page: number; of: number; onGo: (page: number) => void }) {
  const [typed, setTyped] = useState(String(page));
  const go = () => {
    const n = Number(typed);
    if (Number.isInteger(n) && n >= 1 && n <= of) onGo(n);
    else setTyped(String(page));
  };
  return (
    <form className="flex items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground tabular-nums" onSubmit={(e) => { e.preventDefault(); go(); }}>
      <input
        aria-label="Page"
        inputMode="numeric"
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={go}
        className="h-6 w-9 rounded-md border bg-background text-center text-foreground outline-none focus:border-ring"
      />
      of {of}
    </form>
  );
}

function FindBar({ box, bus, onClose }: { box: React.RefObject<HTMLInputElement | null>; bus: EventBus; onClose: () => void }) {
  const [term, setTerm] = useState("");
  const [count, setCount] = useState({ current: 0, total: 0 });

  const find = useCallback(
    (query: string, { type, back = false }: Find) =>
      bus.dispatch("find", { source: null, type, query, caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: back, matchDiacritics: false }),
    [bus],
  );

  useEffect(() => {
    box.current?.focus();
    const counted = ({ matchesCount }: { matchesCount: { current: number; total: number } }) => setCount({ ...matchesCount });
    bus.on("updatefindmatchescount", counted);
    bus.on("updatefindcontrolstate", counted);
    return () => {
      bus.off("updatefindmatchescount", counted);
      bus.off("updatefindcontrolstate", counted);
      bus.dispatch("findbarclose", { source: null });
    };
  }, [box, bus]);

  return (
    <div className="absolute top-3 right-4 z-30 flex items-center gap-1 rounded-lg border bg-background px-2 py-1 shadow-lg">
      <Search className="size-4 shrink-0 text-muted-foreground" />
      <input
        ref={box}
        aria-label="Find in this PDF"
        placeholder="Find in this PDF"
        value={term}
        onChange={(e) => {
          setTerm(e.target.value);
          find(e.target.value, { type: "" });
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") find(term, { type: "again", back: e.shiftKey });
          else if (e.key === "Escape") onClose();
        }}
        className="w-40 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
      />
      <span className="min-w-[3.5ch] text-right text-xs text-muted-foreground tabular-nums">{term ? `${count.current}/${count.total}` : ""}</span>
      <Tool label="Previous match" onClick={() => find(term, { type: "again", back: true })} disabled={count.total === 0}><ChevronUp /></Tool>
      <Tool label="Next match" onClick={() => find(term, { type: "again" })} disabled={count.total === 0}><ChevronDown /></Tool>
      <Tool label="Close find" onClick={onClose}><X /></Tool>
    </div>
  );
}
