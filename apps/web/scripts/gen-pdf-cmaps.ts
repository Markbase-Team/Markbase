import { cpSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { repoRoot } from "@markbase/registry";

// Copies pdf.js's tables for Chinese, Japanese and Korean fonts to
// public/pdf-cmaps, where importing a PDF reads them from
// (packages/features/docs/src/ui/read-office.ts). Without them the text in
// those fonts is missing. Run before `next dev` and `next build`, from the
// installed package, so that they always match the version that reads them.
const pdfjs = dirname(createRequire(join(repoRoot(), "packages/features/docs/package.json")).resolve("pdfjs-dist/package.json"));
cpSync(join(pdfjs, "cmaps"), join(repoRoot(), "apps/web/public/pdf-cmaps"), { recursive: true });
