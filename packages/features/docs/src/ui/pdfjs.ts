/** pdf.js, loaded when a PDF is first opened, with its worker from this build. */
export async function loadPdfjs(): Promise<typeof import("pdfjs-dist")> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc ||= pdfWorker();
  return pdfjs;
}

/** pdf.js's own viewer, which looks for the library on `globalThis` as it loads. */
export async function loadPdfViewer(): Promise<typeof import("pdfjs-dist/web/pdf_viewer.mjs")> {
  Object.assign(globalThis, { pdfjsLib: await loadPdfjs() });
  return import("pdfjs-dist/web/pdf_viewer.mjs");
}

/** Where its worker is. */
export const pdfWorker = (): string => new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();

/** Where its tables for Chinese, Japanese and Korean fonts are: the web app and the desktop app both serve them here. */
export const pdfCmaps = (): string => new URL("/pdfjs/cmaps/", window.location.href).toString();

/** Where its decoders for the images in scanned pages are, beside the tables. */
export const pdfDecoders = (): string => new URL("/pdfjs/wasm/", window.location.href).toString();
