// @vitest-environment jsdom
import "./ui/setup";
import { readFileSync } from "node:fs";
import { act, render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import type * as Y from "yjs";
import { getMarkdown, markdownToDoc, setMarkdown, type DocJSON } from "@markbase/shared/docs";
import { docCrdtPool } from "../src/ui/doc-crdt-pool";
import { browserDocsPorts, type LocalFilePort } from "../src/ui/ports";
import { withPorts } from "./ui/fakes";

// Working around an image: deleting the bullet under it, pasting one into a
// list, an edit arriving from elsewhere, copying. The whole editor with its real
// CRDT binding, on a file on disk so that there is no server; only the upload is
// answered here.

vi.mock("@markbase/ui/use-agent-sessions", () => ({ useAgentSessions: () => ({ sessions: [], loading: false }) }));

const { DocEditor } = await import("../src/ui/doc-editor");

const IMG = "![a](https://x.example/a.png)";
// The pool of open documents keeps the first ports it is given, so there is one file port for all.
const localFile = {
  save: async () => ({ ok: true as const }),
  setEdited: () => {},
  onChanged: () => () => {},
  onFlush: () => () => {},
} as unknown as LocalFilePort;
/** The open document's own text: what is saved, and where an edit from elsewhere arrives. */
let stored: Y.Doc;
let opened = 0;

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ asset: { path: "assets/shot.png", url: "https://s.example/shot?token=1" } }))
  );
});

async function open(md: string): Promise<Editor> {
  document.body.innerHTML = "";
  const docId = `local:/${opened++}.md`;
  const initial = markdownToDoc(md).toJSON() as DocJSON;
  render(withPorts({ localFile }, <DocEditor docId={docId} vaultId="v1" initialDoc={initial} seedMarkdown={md} editable />));
  const dom = () => document.querySelector(".ProseMirror") as (HTMLElement & { editor?: Editor }) | null;
  await waitFor(() => expect(dom()?.editor).toBeTruthy());
  await act(() => new Promise((r) => setTimeout(r, 20))); // the CRDT binds
  stored = (await docCrdtPool({ ...browserDocsPorts, localFile }).join(docId)!).doc;
  return dom()!.editor!;
}

/** Put the caret just after the text `after`, or after the first image. */
function caretAfter(editor: Editor, after: string | "image"): void {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at >= 0) return;
    if (after === "image" ? node.type.name === "image" : node.text === after) at = pos + node.nodeSize;
  });
  editor.commands.setTextSelection(at);
}
function press(editor: Editor, key: string, init: KeyboardEventInit = {}): void {
  act(() => void editor.view.dom.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })));
}
/** jsdom has no typing: an empty bullet is made by deleting its text. */
function empty(editor: Editor, text: string): void {
  caretAfter(editor, text);
  const { from } = editor.state.selection;
  act(() => void editor.commands.deleteRange({ from: from - text.length, to: from }));
}
const images = (editor: Editor): number => {
  let n = 0;
  editor.state.doc.descendants((node) => void (n += node.type.name === "image" ? 1 : 0));
  return n;
};
const outline = (editor: Editor): string => editor.state.doc.toString();
const imageSelected = (editor: Editor): boolean =>
  editor.state.selection instanceof NodeSelection && editor.state.selection.node.type.name === "image";

describe("deleting the bullet under an image", () => {
  it.each([
    ["a bullet", `- one\n- ${IMG}\n- x\n`],
    ["the last lines of a bullet with words", `- one\n\n  ${IMG}\n- x\n`],
    ["a bullet with the empty one nested", `- ${IMG}\n  - x\n`],
    ["a numbered item", `1. ${IMG}\n2. x\n`],
    ["a checkbox", `- [ ] ${IMG}\n- [ ] x\n`],
    ["a paragraph above the list", `${IMG}\n\n- x\n`],
  ])("keeps the image in %s, and selects it before a press deletes it", async (_where, md) => {
    const editor = await open(md);
    empty(editor, "x");
    let presses = 0;
    while (!imageSelected(editor) && presses++ < 6) {
      press(editor, "Backspace");
      expect(images(editor)).toBe(1);
    }
    expect(imageSelected(editor)).toBe(true);
    press(editor, "Backspace", { repeat: true }); // the key still held down
    expect(images(editor)).toBe(1);
    press(editor, "Backspace");
    expect(images(editor)).toBe(0);
  });

  it("selects an image that Delete runs into, too", async () => {
    const editor = await open(`one ${IMG}\n`);
    caretAfter(editor, "one ");
    press(editor, "Delete");
    expect(imageSelected(editor)).toBe(true);
    press(editor, "Delete");
    expect(outline(editor)).toBe('doc(paragraph("one "))');
  });
});

describe("Backspace at the start of a list item with an image", () => {
  const SECOND = "![b](https://x.example/b.png)";
  /** Into the line that holds the image `alt`, before it. */
  function caretBefore(editor: Editor, alt: string): void {
    editor.state.doc.descendants((node, pos) => void (node.attrs.alt === alt && editor.commands.setTextSelection(pos)));
  }
  /** The lists of the saved document, opened again. */
  const reopened = (): string => markdownToDoc(getMarkdown(stored)).toString();

  it.each([
    ["numbers", "1. ", "2. ", "orderedList(listItem"],
    ["bullets", "- ", "- ", "bulletList(listItem"],
    ["to-dos", "- [ ] ", "- [ ] ", "taskList(taskItem"],
  ])("puts both images in the item above, in %s, and saves them there", async (_kind, one, two, list) => {
    const pad = " ".repeat(one.startsWith("1") ? 3 : 2);
    const editor = await open(`${one}two\n\n${pad}${IMG}\n${two}${SECOND}\n`);
    caretBefore(editor, "b");
    press(editor, "Backspace");
    const joined = `${list}(paragraph("two"), paragraph(image), paragraph(image)))`;
    expect(outline(editor)).toContain(joined);
    expect(reopened()).toContain(joined);
    expect(getMarkdown(stored).indexOf("a.png")).toBeLessThan(getMarkdown(stored).indexOf("b.png"));
  });

  it("moves every image of the item in one press", async () => {
    const editor = await open(`1. one\n2. two\n3. ${IMG}\n\n   ${SECOND}\n`);
    caretBefore(editor, "a");
    press(editor, "Backspace");
    const joined = 'orderedList(listItem(paragraph("one")), listItem(paragraph("two"), paragraph(image), paragraph(image)))';
    expect(outline(editor)).toContain(joined);
    expect(editor.state.selection.$from.nodeAfter?.attrs.alt).toBe("a");
    expect(reopened()).toContain(joined);
  });

  it.each([
    ["numbers", "1. ", "orderedList(listItem"],
    ["bullets", "- ", "bulletList(listItem"],
    ["to-dos", "- [ ] ", "taskList(taskItem"],
  ])("puts an image right under the list in its last item, in %s, and saves it there", async (_kind, marker, list) => {
    const editor = await open(`${marker}${IMG}\n\n${SECOND}\n\nafter\n`);
    caretBefore(editor, "b");
    press(editor, "Backspace");
    const joined = `${list}(paragraph(image), paragraph(image))), paragraph("after")`;
    expect(outline(editor)).toContain(joined);
    expect(reopened()).toContain(joined);
    expect(editor.state.selection.$from.nodeAfter?.attrs.alt).toBe("b");
  });

  it("adds words right under a list to its last line, as before", async () => {
    const editor = await open(`- ${IMG}\n\nafter\n`);
    caretAfter(editor, "after");
    editor.commands.setTextSelection(editor.state.selection.from - "after".length);
    press(editor, "Backspace");
    expect(outline(editor)).toContain('bulletList(listItem(paragraph(image, "after")))');
  });

  it("does the same from an empty line above the image", async () => {
    const editor = await open(`1. ${IMG}\n2. x\n\n   ${SECOND}\n`);
    empty(editor, "x");
    press(editor, "Backspace");
    expect(outline(editor)).toContain("orderedList(listItem(paragraph(image), paragraph(image)))");
  });

  it("takes the place of an empty item above", async () => {
    const editor = await open(`1. one\n2. \n3. ${IMG}\n4. four\n`);
    caretBefore(editor, "a");
    press(editor, "Backspace");
    const list = 'orderedList(listItem(paragraph("one")), listItem(paragraph(image)), listItem(paragraph("four")))';
    expect(outline(editor)).toContain(list);
    expect(reopened()).toContain(list);
  });

  it("deletes an empty line under an image without taking the item out of the list", async () => {
    const editor = await open(`- ${IMG}\n\n  x\n`);
    empty(editor, "x");
    press(editor, "Backspace");
    expect(outline(editor)).toContain("bulletList(listItem(paragraph(image)))");
    expect(editor.state.selection.$from.nodeBefore?.type.name).toBe("image");
  });

  it("leaves an item of words, and the first item, to come out of the list", async () => {
    const editor = await open(`- ${IMG}\n- x\n`);
    caretAfter(editor, "x");
    editor.commands.setTextSelection(editor.state.selection.from - 1);
    press(editor, "Backspace");
    expect(outline(editor)).toMatch(/^doc\(bulletList\(listItem\(paragraph\(image\)\)\), paragraph\("x"\)/);
    caretBefore(editor, "a");
    press(editor, "Backspace");
    expect(outline(editor)).toMatch(/^doc\(paragraph\(image\), paragraph\("x"\)/);
  });
});

it("draws an image in its line, so that a list's number is beside it and not below", async () => {
  const editor = await open(`1. ${IMG}\n`);
  const css = document.createElement("style");
  // The website's typography first: it makes every image a block.
  css.textContent = `.prose :where(img) { display: block; }\n${readFileSync(`${import.meta.dirname}/../src/ui/tiptap.css`, "utf8")}`;
  document.head.append(css);
  const { display, verticalAlign } = getComputedStyle(editor.view.dom.querySelector("img[alt=a]")!);
  css.remove();
  expect({ display, verticalAlign }).toEqual({ display: "inline-block", verticalAlign: "top" });
});

describe("the caret around an image", () => {
  const screenshot = () => new File(["x"], "shot.png", { type: "image/png" });
  async function paste(editor: Editor): Promise<void> {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { files: [screenshot()], getData: () => "" } });
    const before = images(editor);
    editor.view.dom.dispatchEvent(event);
    await waitFor(() => expect(images(editor)).toBe(before + 1));
    await act(() => new Promise((r) => setTimeout(r, 20))); // the editor re-reads its images
  }

  it("stays after an image pasted into a list", async () => {
    const editor = await open("- one\n- two\n- three\n\nend\n");
    caretAfter(editor, "two");
    await paste(editor);
    act(() => void editor.commands.insertContent("!"));
    expect(outline(editor)).toContain('listItem(paragraph("two", image, "!"))');
    expect(getMarkdown(stored)).toContain("- two![shot.png](assets/shot.png)!\n");
  });

  it("goes below a title an image was pasted under, so the next one follows it", async () => {
    const editor = await open("# Title\n\nend\n");
    caretAfter(editor, "Title");
    await paste(editor);
    act(() => void editor.commands.insertContent("!"));
    expect(outline(editor)).toBe('doc(heading("Title"), paragraph(image, "!"), paragraph("end"))');
  });

  it.each([
    ["after the image", "image"],
    ["in the empty bullet under it", "x"],
  ])("stays %s when an edit arrives from elsewhere", async (_where, at) => {
    const md = `top\n\n- one\n- ${IMG}\n- x\n- after\n`;
    const editor = await open(md);
    if (at === "x") empty(editor, "x");
    else caretAfter(editor, at);
    const index = editor.state.selection.$from.index(1);
    const offset = editor.state.selection.$from.parentOffset;
    act(() => setMarkdown(stored, getMarkdown(stored).replace("top", "top, changed"), "file"));
    expect(outline(editor)).toContain("top, changed");
    expect(editor.state.selection.$from.index(1)).toBe(index);
    expect(editor.state.selection.$from.parentOffset).toBe(offset);
  });
});

describe("dropping an image", () => {
  it("puts a file where it was dropped, and leaves an image moved within the document to ProseMirror", async () => {
    const editor = await open("one\n\ntwo\n");
    const { view } = editor;
    caretAfter(editor, "two");
    vi.spyOn(view, "posAtCoords").mockReturnValue({ pos: 4, inside: 0, affinity: 0 });
    const event = new Event("drop") as DragEvent;
    Object.defineProperty(event, "dataTransfer", { value: { files: [new File(["x"], "a.png", { type: "image/png" })] } });
    const slice = editor.state.doc.slice(0, 0);
    expect(view.someProp("handleDrop", (f) => f(view, event, slice, true))).toBeFalsy();
    expect(view.someProp("handleDrop", (f) => f(view, event, slice, false))).toBe(true);
    await waitFor(() => expect(outline(editor)).toBe('doc(paragraph("one", image), paragraph("two"))'));
  });
});

describe("copying", () => {
  const copied = (editor: Editor): string => editor.view.serializeForClipboard(editor.state.selection.content()).text;

  it("copies a selected image, a word, and several bullets as markdown", async () => {
    const editor = await open(`- one **two**\n- ${IMG}\n- three\n`);
    caretAfter(editor, "image");
    const after = editor.state.selection.from;
    editor.commands.setNodeSelection(after - 1);
    expect(copied(editor)).toBe(IMG);

    caretAfter(editor, "two");
    const end = editor.state.selection.from;
    editor.commands.setTextSelection({ from: end - 3, to: end });
    expect(copied(editor)).toBe("**two**");

    editor.commands.setTextSelection({ from: 3, to: after });
    expect(copied(editor)).toBe(`- one **two**\n- ${IMG}`);
  });

  it("copies part of a code block as the code alone", async () => {
    const editor = await open("```js\na * b * c\n```\n");
    editor.commands.setTextSelection({ from: 1, to: 6 });
    expect(copied(editor)).toBe("a * b");
  });
});

describe("pasting an image copied from another document", () => {
  const FROM = "https://s.example/storage/v1/object/sign/vault-assets/v0/abc?token=1";
  const HTML = `<p data-pm-slice="0 0 []">before</p><p><img src="${FROM}" alt="chart"></p><p>after</p>`;
  const uploads = (): File[] =>
    vi.mocked(fetch).mock.calls.flatMap(([, init]) => (init?.body instanceof FormData ? [init.body.get("file") as File] : []));

  function answerWith(file: () => Response): void {
    vi.mocked(fetch).mockImplementation(async (url) =>
      String(url) === FROM ? file() : Response.json({ asset: { path: "assets/chart.png", url: "https://s.example/new?token=1" } })
    );
  }

  it("copies the file into this document's vault and keeps its path, not the URL", async () => {
    answerWith(() => new Response("bytes", { headers: { "content-type": "image/png" } }));
    const editor = await open("top\n\nend\n");
    caretAfter(editor, "top");
    editor.view.pasteHTML(HTML, new Event("paste") as ClipboardEvent);
    await waitFor(() => expect(images(editor)).toBe(1));
    expect(uploads().map((f) => f.name)).toEqual(["chart.png"]);
    expect(getMarkdown(stored)).toContain("![chart](assets/chart.png)");
    expect(getMarkdown(stored)).not.toContain("token");
    expect(getMarkdown(stored)).toContain("after");
  });

  it("pastes the words without an image that can no longer be fetched", async () => {
    answerWith(() => new Response("expired", { status: 400 }));
    const editor = await open("top\n");
    caretAfter(editor, "top");
    editor.view.pasteHTML(HTML, new Event("paste") as ClipboardEvent);
    await waitFor(() => expect(outline(editor)).toContain("after"));
    expect(images(editor)).toBe(0);
    expect(uploads()).toEqual([]);
  });

  it("leaves an image of this document, and one from the web, as they are", async () => {
    const editor = await open("top\n");
    caretAfter(editor, "top");
    editor.view.pasteHTML('<p><img src="https://x.example/web.png"></p>', new Event("paste") as ClipboardEvent);
    expect(images(editor)).toBe(1);
    expect(uploads()).toEqual([]);
  });
});
