// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { docExtensions, docToMarkdown, markdownToDoc } from "@markbase/shared/docs";
import { CitationChip, citationAt, findCitations } from "../src/ui/citation-chip";

// A citation, `[title](doc): "quote"`, drawn for people: the link a chip with
// the quote as its tooltip, the quote hidden until the caret is on it. The
// document itself never changes.

let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
});

function mount(md: string): Editor {
  editor = new Editor({ element: document.createElement("div"), extensions: [...docExtensions, CitationChip], content: markdownToDoc(md).toJSON() });
  return editor;
}

const LINE = '- Eval host is an H200. [GPU machines](infra/gpus.md): "eval host: H200"\n';
const chips = (e: Editor) => [...e.view.dom.querySelectorAll(".citation-chip")];
const hidden = (e: Editor) => [...e.view.dom.querySelectorAll(".citation-quote")].map((n) => n.textContent);

describe("CitationChip", () => {
  it("draws the link as a chip with the quote as its title, and hides the quote", () => {
    const e = mount(LINE);
    expect(chips(e).map((c) => [c.textContent, c.getAttribute("title")])).toEqual([["GPU machines", "“eval host: H200”"]]);
    expect(hidden(e)).toEqual([': "eval host: H200"']);
  });

  it("changes nothing in the document", () => {
    const e = mount(LINE);
    expect(docToMarkdown(e.state.doc)).toBe(docToMarkdown(markdownToDoc(LINE)));
  });

  it("shows the quote again while the caret is on the citation, and hides it when it leaves", () => {
    const e = mount(LINE);
    const [c] = findCitations(e.state.doc);
    e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, c.quoteTo - 2)));
    expect(hidden(e)).toEqual([]);
    expect(chips(e)[0].className).toBe("citation-chip citation-open");
    e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, 3)));
    expect(hidden(e)).toEqual([': "eval host: H200"']);
  });

  it("reads every quote of a citation, across formatting, and finds it again after an edit", () => {
    const e = mount('Spare. [KL](kl.md): "**32 B300**", "until Sept" then prose.\n');
    const [c] = findCitations(e.state.doc);
    expect(c.quotes).toEqual(["32 B300", "until Sept"]);
    expect(e.state.doc.textBetween(c.linkTo, c.quoteTo)).toBe(': "32 B300", "until Sept"');
    e.commands.insertContentAt(1, "Now ");
    expect(findCitations(e.state.doc)[0].linkFrom).toBe(c.linkFrom + 4);
  });

  it("counts a mention or a line break before a citation as one position", () => {
    const e = mount('Before  \nafter [Doc](doc.md): "q"\n');
    const [c] = findCitations(e.state.doc);
    expect(e.state.doc.textBetween(c.linkFrom, c.linkTo)).toBe("Doc");
  });

  it("reads a link whose text is partly bold as one link, and tells two links side by side apart", () => {
    const e = mount('[**GPU** machines](a.md): "q" and [x](x.md)[y](y.md): "r"\n');
    const found = findCitations(e.state.doc).map((c) => [e.state.doc.textBetween(c.linkFrom, c.linkTo), c.href, c.quotes]);
    expect(found).toEqual([["GPU machines", "a.md", ["q"]], ["y", "y.md", ["r"]]]);
  });

  it("leaves a link to a web page, and a link with no quote, as links", () => {
    const e = mount('[Site](https://example.com): "no" and [notes](notes.md) alone.\n');
    expect(findCitations(e.state.doc)).toEqual([]);
    expect(chips(e)).toEqual([]);
  });

  it("sends a click that lands between a chip and its hidden quote to the end of the quote", () => {
    const e = mount(LINE);
    const view = e.view;
    const [c] = findCitations(e.state.doc);
    const down = () => view.someProp("handleDOMEvents", (h) => h.mousedown?.(view, new MouseEvent("mousedown")));
    const click = (pos: number) => view.someProp("handleClick", (f) => f(view, pos, new MouseEvent("click")));

    // Hidden at mousedown: past the end of the line reads as the end of the link.
    down();
    expect(click(c.linkTo)).toBe(true);
    expect(e.state.selection.from).toBe(c.quoteTo);

    // Shown at mousedown (the caret is on it): a click into the quote stays put.
    down();
    expect(click(c.linkTo + 3)).toBeFalsy();

    // Away from any citation, or with no mousedown before it: nothing to move.
    e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, 3)));
    down();
    expect(click(3)).toBeFalsy();
    expect(click(c.linkTo)).toBeFalsy();
  });

  it("names the citation whose link is at a position", () => {
    const e = mount(LINE);
    const [c] = findCitations(e.state.doc);
    expect(citationAt(e.state, c.linkFrom)?.href).toBe("infra/gpus.md");
    expect(citationAt(e.state, c.linkTo)).toBeNull();
  });

  it("finds no citation in an editor without the extension", () => {
    editor = new Editor({ element: document.createElement("div"), extensions: docExtensions, content: markdownToDoc(LINE).toJSON() });
    expect(citationAt(editor.state, 30)).toBeNull();
  });

  it("draws nothing in a document with no citations", () => {
    const e = mount("Plain text.\n");
    expect(chips(e)).toEqual([]);
    expect(citationAt(e.state, 1)).toBeNull();
  });
});
