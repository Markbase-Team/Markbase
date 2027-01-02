import { cpSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { repoRoot } from "@markbase/registry";

// Copies what pdf.js asks for while it reads a PDF to public/pdfjs, where
// packages/features/docs/src/ui/pdfjs.ts points it: its tables for Chinese,
// Japanese and Korean fonts, without which their text is missing, and its
// decoders for the images in scanned pages. Run before `next dev` and
// `next build`, from the installed package, so that they always match the
// version that reads them.
const pdfjs = dirname(createRequire(join(repoRoot(), "packages/features/docs/package.json")).resolve("pdfjs-dist/package.json"));
for (const part of ["cmaps", "wasm"]) cpSync(join(pdfjs, part), join(repoRoot(), "apps/web/public/pdfjs", part), { recursive: true });
