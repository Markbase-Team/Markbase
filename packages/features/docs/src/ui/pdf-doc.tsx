"use client";

import { Loader2 } from "lucide-react";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import { docAssetsPath } from "@markbase/shared/docs";
import { loadPdfjs, pdfCmaps, pdfDecoders } from "./pdfjs";
import { useDocAnswer } from "./use-doc-answer";

// A PDF as its pages, where a document's text would be (@markbase/shared/docs/pdf-file).
// Each page is drawn when it comes near, with its words over it to select and copy.

type Answer = { assets: { path: string; url: string | null }[] };

/** How far below and above what is on screen a page is drawn. */
const NEAR = "800px";

export function PdfDoc({ docId, path }: { docId: string; /** From the vault's root: `/assets/Report.pdf`. */ path: string }) {
  const { answer, failed } = useDocAnswer<Answer>(docId, docAssetsPath(docId));
  const found = answer?.assets.find((a) => `/${a.path}` === path)?.url ?? null;
  // A new address comes with each answer. The pages already have their file.
  const [url, setUrl] = useState<string | null>(null);
  if (found && !url) setUrl(found);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    if (!url) return;
    let gone = false;
    let close = () => {};
    void (async () => {
      try {
        const pdfjs = await loadPdfjs();
        if (gone) return;
        const task = pdfjs.getDocument({ url, cMapUrl: pdfCmaps(), cMapPacked: true, wasmUrl: pdfDecoders() });
        close = () => void task.destroy();
        const opened = await task.promise;
        if (!gone) setPdf(opened);
      } catch (e) {
        if (gone) return;
        console.error("[pdf]", e);
        setBroken(true);
      }
    })();
    return () => {
      gone = true;
      close();
    };
  }, [url]);

  if (broken || (!url && (failed || answer))) {
    return <p className="py-16 text-center text-sm text-muted-foreground">This PDF could not be opened. Check your connection, then open it again.</p>;
  }
  if (!pdf) return <PdfOpening />;
  return (
    <div className="space-y-4" data-testid="pdf-pages">
      {Array.from({ length: pdf.numPages }, (_, i) => (
        <PdfPage key={i} pdf={pdf} number={i + 1} />
      ))}
    </div>
  );
}

/** In the place of the pages until they are here. */
export function PdfOpening() {
  return <Loader2 aria-label="Opening the PDF" className="mx-auto my-16 size-5 animate-spin text-muted-foreground" />;
}

function PdfPage({ pdf, number }: { pdf: PDFDocumentProxy; number: number }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const words = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [width, setWidth] = useState(0);
  // Letter paper until the page says its own size.
  const [ratio, setRatio] = useState(11 / 8.5);

  useEffect(() => {
    const el = box.current!;
    // The margin counts from what scrolls, which is the document's column and not the window.
    const seen = new IntersectionObserver((seen) => setNear(seen.at(-1)!.isIntersecting), { root: el.closest(".overflow-y-auto"), rootMargin: NEAR });
    const sized = new ResizeObserver(() => setWidth(el.clientWidth));
    seen.observe(el);
    sized.observe(el);
    return () => {
      seen.disconnect();
      sized.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!near || width === 0) return;
    let gone = false;
    let page: PDFPageProxy | null = null;
    let stop = () => {};
    const paper = canvas.current!;
    const layer = words.current!;
    void (async () => {
      const { TextLayer } = await loadPdfjs();
      page = await pdf.getPage(number);
      if (gone) return;
      const natural = page.getViewport({ scale: 1 });
      setRatio(natural.height / natural.width);
      const viewport = page.getViewport({ scale: width / natural.width });
      const sharp = window.devicePixelRatio || 1;
      paper.width = Math.floor(viewport.width * sharp);
      paper.height = Math.floor(viewport.height * sharp);
      const drawing = page.render({ canvas: paper, viewport, transform: [sharp, 0, 0, sharp, 0, 0] });
      stop = () => drawing.cancel();
      await drawing.promise;
      if (gone) return;
      layer.replaceChildren();
      layer.style.setProperty("--total-scale-factor", String(viewport.scale));
      const text = new TextLayer({ textContentSource: page.streamTextContent(), container: layer, viewport });
      stop = () => text.cancel();
      await text.render();
    })().catch((e) => {
      if (!gone) console.error(`[pdf] page ${number}:`, e);
    });
    return () => {
      gone = true;
      stop();
      // A long PDF would otherwise hold every page it was scrolled past.
      paper.width = paper.height = 0;
      layer.replaceChildren();
      page?.cleanup();
    };
  }, [pdf, number, near, width]);

  return (
    <div ref={box} role="group" aria-label={`Page ${number}`} className="relative overflow-hidden rounded-sm border bg-white" style={{ aspectRatio: `1 / ${ratio}` }}>
      <canvas ref={canvas} className="absolute inset-0 size-full" />
      <div ref={words} className="pdf-words" />
    </div>
  );
}
