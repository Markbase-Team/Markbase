// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { docExtensions, markdownToDoc } from "@markbase/shared/docs";
import { DocChangedBlocks, setChangedBlocks } from "../src/ui/doc-changed-blocks";

// The lime mark on the blocks that changed since the last check: a decoration
// on the top-level blocks the timeline names, counted without the front
// matter node, and gone again when the list is emptied.

const MD = "---\ntype: runbook\n---\n\n# API\n\n1. Check.\n2. Roll back.\n\nThen wait.\n";

function editor(): Editor {
  const el = document.createElement("div");
  document.body.appendChild(el);
  return new Editor({ element: el, extensions: [...docExtensions, DocChangedBlocks], content: markdownToDoc(MD).toJSON() });
}
const marked = (ed: Editor) => [...ed.view.dom.querySelectorAll(".doc-changed")].map((n) => n.textContent?.trim().slice(0, 8));

describe("DocChangedBlocks", () => {
  it("marks the named units, a block or one list item, skipping the front matter node", () => {
    const ed = editor();
    expect(marked(ed)).toEqual([]);
    setChangedBlocks(ed, [2]);
    expect(marked(ed)).toEqual(["Roll bac"]);
    setChangedBlocks(ed, [0, 3]);
    expect(marked(ed)).toEqual(["API", "Then wai"]);
    setChangedBlocks(ed, []);
    expect(marked(ed)).toEqual([]);
    ed.destroy();
  });

  it("keeps the marks through an unrelated edit, and ignores a block that isn't there", () => {
    const ed = editor();
    setChangedBlocks(ed, [3, 9]);
    ed.commands.insertContentAt(ed.state.doc.content.size, "<p>More.</p>");
    expect(marked(ed)).toEqual(["Then wai"]);
    ed.destroy();
  });
});
