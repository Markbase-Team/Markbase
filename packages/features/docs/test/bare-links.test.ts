// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { docExtensions, docToMarkdown, markdownToDoc } from "@markbase/shared/docs";
import { BareLinks } from "../src/ui/bare-links";

let editor: Editor | undefined;
afterEach(() => editor?.destroy());

it("draws a bare address as a link and saves it as it was", () => {
  const markdown = "see https://e.com/a, `https://code.com` www.f.com and README.md\n\n```\nhttps://block.com\n```";
  editor = new Editor({ extensions: [...docExtensions, BareLinks], content: markdownToDoc(markdown).toJSON() });
  const hrefs = () => [...editor!.view.dom.querySelectorAll("a")].map((a) => a.getAttribute("href"));
  expect(hrefs()).toEqual(["https://e.com/a", "http://www.f.com"]);
  expect(docToMarkdown(editor.state.doc)).toBe(markdown);
  // They follow the text as it is typed in.
  editor.view.dispatch(editor.state.tr.insertText("b", editor.state.doc.textContent.indexOf("/a") + 3));
  expect(hrefs()).toEqual(["https://e.com/ab", "http://www.f.com"]);
});
