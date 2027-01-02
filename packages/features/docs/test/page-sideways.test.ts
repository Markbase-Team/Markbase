import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { DOC_SURFACE_CLASS } from "../src/ui/doc-surface";

// A document's page never moves sideways. `overflow-y-auto` alone lets it: the
// browser then scrolls the other way too, by whatever sticks out of the page (a
// change's chip in a table's last cell did). What is truly wide scrolls in its
// own box. jsdom has no layout, so this reads the source.

const ui = (file: string) => readFileSync(`${import.meta.dirname}/../src/ui/${file}`, "utf8");

it("keeps the page from scrolling sideways, wherever a document is drawn", () => {
  const panes = [
    /ref=\{scrollRef\} className="([^"]+)"/.exec(ui("doc-view.tsx"))?.[1],
    /"(quiet-scrollbar relative [^"]+)"/.exec(ui("doc-editor.tsx"))?.[1],
    DOC_SURFACE_CLASS,
  ];
  for (const pane of panes) {
    expect(pane).toContain("overflow-y-auto");
    expect(pane).toContain("overflow-x-hidden");
  }
});

it("gives a wide table a box of its own to scroll in", () => {
  expect(/\.ProseMirror \.tableWrapper \{([^}]*)\}/.exec(ui("tiptap.css"))?.[1]).toContain("overflow-x: auto");
});
