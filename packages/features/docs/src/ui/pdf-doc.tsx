"use client";

import { lazy, Suspense, useState, type ReactNode } from "react";
import { docAssetsPath } from "@markbase/shared/docs";
import { FileBroken, FileOpening } from "./file-opening";
import { useDocAnswer } from "./use-doc-answer";

// A document that is a PDF (@markbase/shared/docs/office-file), across its whole
// tab. The viewer, and pdf.js with it, is loaded when the first one is opened.

const PdfViewer = lazy(() => import("./pdf-viewer"));

type Answer = { assets: { path: string; url: string | null }[] };

export function PdfDoc({ docId, path, title, ...bar }: { docId: string; /** From the vault's root: `/assets/Report.pdf`. */ path: string; title: string; lead?: ReactNode; actions?: ReactNode }) {
  const { answer, failed } = useDocAnswer<Answer>(docId, docAssetsPath(docId));
  const found = answer?.assets.find((a) => `/${a.path}` === path)?.url ?? null;
  // A new address comes with each answer. The pages already have their file.
  const [url, setUrl] = useState<string | null>(null);
  if (found && !url) setUrl(found);

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1">
      {url ? (
        <Suspense fallback={<FileOpening />}>
          <PdfViewer url={url} name={title} {...bar} />
        </Suspense>
      ) : failed || answer ? (
        <FileBroken />
      ) : (
        <FileOpening />
      )}
    </div>
  );
}
