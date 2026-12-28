// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { docExtensions, docToMarkdown, markdownToDoc } from "@markbase/shared/docs";
import { CitationChip, citationAt, findCitations } from "../src/ui/citation-chip";

// A citation, `[title](doc): "quote"`, drawn for people: the source a link
// with the quote as its tooltip, the quote hidden wherever the caret is. The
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
  it("draws the source with the quote as its title, and hides the quote", () => {
    const e = mount(LINE);
    expect(chips(e).map((c) => [c.textContent, c.getAttribute("title")])).toEqual([["GPU machines", "“eval host: H200”\nClick to open it in GPU machines"]]);
    expect(hidden(e)).toEqual([': "eval host: H200"']);
  });

  it("changes nothing in the document", () => {
    const e = mount(LINE);
    expect(docToMarkdown(e.state.doc)).toBe(docToMarkdown(markdownToDoc(LINE)));
  });

  it("shows the same page wherever the caret is", () => {
    const e = mount(LINE);
    const page = () => [chips(e).map((c) => c.className), hidden(e)];
    const before = page();
    for (let at = 3; at < e.state.doc.content.size - 2; at++) {
      e.commands.setTextSelection(at);
      expect(page()).toEqual(before);
    }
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

  describe("with the caret beside a source", () => {
    const TAILED = 'Host. [GPU](gpus.md): "eval host" tail\n';
    const select = (e: Editor, from: number, to = from) => e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, from, to)));
    const press = (e: Editor, key: string, init: KeyboardEventInit = {}) => e.view.someProp("handleKeyDown", (f) => f(e.view, new KeyboardEvent("keydown", { key, ...init })));

    it("keeps it out of the hidden quote, so typing never splits the citation", () => {
      const e = mount(TAILED);
      const [c] = findCitations(e.state.doc);
      for (let at = c.linkTo; at < c.quoteTo; at++) {
        select(e, 1);
        select(e, at);
        expect(e.state.selection.head).toBe(c.quoteTo);
      }
      // Leftwards from after it: into the words.
      select(e, c.linkTo);
      expect(e.state.selection.head).toBe(c.linkTo - 1);
      // A click is not a step to the left.
      select(e, c.quoteTo);
      e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, c.linkTo)).setMeta("pointer", true));
      expect(e.state.selection.head).toBe(c.quoteTo);
    });

    it("deletes the source and its quote together", () => {
      const e = mount(TAILED);
      const [c] = findCitations(e.state.doc);
      select(e, c.quoteTo);
      expect(press(e, "Backspace")).toBe(true);
      expect(docToMarkdown(e.state.doc)).toBe(docToMarkdown(markdownToDoc("Host.  tail\n")));

      // Its words deleted, whichever way; and changed, it is still a source.
      const erased = mount(TAILED);
      erased.view.dispatch(erased.state.tr.delete(c.linkFrom, c.linkTo));
      expect(erased.state.doc.textContent).toBe("Host.  tail");
      const renamed = mount(TAILED);
      renamed.view.dispatch(renamed.state.tr.insertText("Box", c.linkFrom, c.linkTo));
      expect(docToMarkdown(renamed.state.doc)).toContain('[Box](gpus.md): "eval host" tail');
    });

    it("leaves every other key, and a caret elsewhere, to the editor", () => {
      const e = mount(TAILED);
      const [c] = findCitations(e.state.doc);
      const text = e.state.doc.textContent;
      select(e, c.quoteTo);
      press(e, "a");
      press(e, "Backspace", { metaKey: true });
      select(e, 3);
      press(e, "Delete");
      expect(e.state.doc.textContent).toBe(text);
    });

    it("selects the quote with its source, and not with the words after it", () => {
      const e = mount(TAILED);
      const [c] = findCitations(e.state.doc);
      const ends = () => [e.state.selection.anchor, e.state.selection.head];
      select(e, c.linkFrom, c.linkTo);
      expect(ends()).toEqual([c.linkFrom, c.quoteTo]);
      select(e, c.linkTo, c.linkFrom);
      expect(ends()).toEqual([c.quoteTo, c.linkFrom]);
      select(e, c.linkTo, c.quoteTo + 5);
      expect(ends()).toEqual([c.quoteTo, c.quoteTo + 5]);
      // Part of its words: the quote stays with the rest of them.
      select(e, c.linkFrom + 1, c.quoteTo - 2);
      expect(ends()).toEqual([c.linkFrom + 1, c.linkTo]);
      // Nothing but hidden text.
      select(e, c.linkTo + 1, c.quoteTo - 1);
      expect(ends()).toEqual([c.quoteTo, c.quoteTo]);
    });

    it("deletes nothing when the content is set anew", () => {
      const e = mount(TAILED);
      e.commands.setContent(markdownToDoc(`Before. ${TAILED}`).toJSON());
      expect(docToMarkdown(e.state.doc)).toBe(docToMarkdown(markdownToDoc(`Before. ${TAILED}`)));
    });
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
