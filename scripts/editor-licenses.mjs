// The licences of the Word and PowerPoint editors, and of the fonts that come
// with them, in one file that travels with what we ship: the website serves it
// at /licenses/editors.txt, and the Mac app has it in its Resources. Run it
// after either editor is upgraded: node scripts/editor-licenses.mjs
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const homes = ["node_modules", "packages/features/docs/node_modules"].map((d) => join(root, d));
const said = new Set();
const parts = [];
const add = (title, text) => {
  // The same Apache licence comes with each package.
  if (said.has(text)) return;
  said.add(text);
  parts.push(`${"=".repeat(78)}\n${title}\n${"=".repeat(78)}\n\n${text.trim()}\n`);
};

for (const scope of ["@docx-editor.dev", "@pptx-editor.dev"]) {
  for (const home of homes.map((h) => join(h, scope)).filter(existsSync)) {
    for (const name of readdirSync(home).sort()) {
      const dir = join(home, name);
      const { version } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
      const licenses = existsSync(join(dir, "licenses")) ? readdirSync(join(dir, "licenses")).sort().map((f) => `licenses/${f}`) : [];
      for (const file of ["LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.md", ...licenses]) {
        if (existsSync(join(dir, file))) add(`${scope}/${name} ${version}: ${file}`, readFileSync(join(dir, file), "utf8"));
      }
    }
  }
}

const out = join(root, "apps/web/public/licenses/editors.txt");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, parts.join("\n"));
console.log(`${parts.length} texts in ${out}`);
