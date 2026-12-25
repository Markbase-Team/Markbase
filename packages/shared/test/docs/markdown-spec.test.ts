import { describe, it, expect } from "vitest";
import type { Node } from "@tiptap/pm/model";
import { Fragment } from "@tiptap/pm/model";
import { markdownToDoc, docToMarkdown } from "../../src/docs/markdown";
import { asSeen, nestInline } from "../../src/docs/inline-nesting";
import commonmark from "./fixtures/commonmark-0.31.2.json";
import gfm from "./fixtures/gfm-0.29-extensions.json";

// Every example of the CommonMark spec, and of GitHub's additions to it, opened
// in the editor's schema and saved. A save may write the markdown another way
// (`*` for `_`), but the document has to read the same when it is opened again.

/** The document as it reads: marks nested one way, however they were typed. */
function reads(node: Node): Node {
  if (node.isTextblock) return nestInline(asSeen(node));
  const children: Node[] = [];
  node.forEach((child) => children.push(reads(child)));
  return node.copy(Fragment.fromArray(children));
}

// What a save still changes, and why. An example that starts to pass has to
// leave this list, so the list is what is left to fix.
const KNOWN: Record<string, Record<number, string>> = {
  CommonMark: {
    301: "`-` and `+` side by side are two lists; the editor joins them (join-adjacent-lists.ts)",
    302: "`1.` and `1)` side by side are two lists; the editor joins them",
    349: "a lone backtick against inline code",
    450: "a lone star in italics",
    453: "a lone star in bold",
    470: "a lone star inside bold inside italics",
  },
  GFM: {},
};

for (const [suite, examples] of Object.entries({ CommonMark: commonmark, GFM: gfm })) {
  describe(`${suite}: saving a document leaves it reading the same`, () => {
    for (const { example, section, markdown } of examples) {
      const known = KNOWN[suite][example];
      it(`${example} (${section})${known ? `, known: ${known}` : ""}`, () => {
        const doc = markdownToDoc(markdown);
        const saved = docToMarkdown(doc);
        const again = markdownToDoc(saved);
        const same = reads(again).eq(reads(doc));
        expect(same, `${JSON.stringify(markdown)} was saved as ${JSON.stringify(saved)}`).toBe(!known);
        if (!known) expect(docToMarkdown(again), "saving twice").toBe(saved);
      });
    }
  });
}
