// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { createDoc, docExtensions, docJsonToMarkdown, EditorBinding, getMarkdown, type DocJSON } from "@markbase/shared/docs";

// One keystroke saves the whole document, so typing in one line must leave
// every other line of the file as it was.

const FILE = `# Notes

> [!NOTE]
> Read \\*this\\* first
> then [\`foo()\`](https://e.com/foo) and **\`npm run\`**

| Name | Cost |
| :--- | ---: |
| **a** | [\\$5](a.md) |
| \`x \\| y\` | one<br>two |

- # A
- \`\`\`
  a

  b
  \`\`\`

text[^1] wraps
here&nbsp;too

[^1]: https://e.com

last`;

let editor: Editor | undefined;
afterEach(() => editor?.destroy());

function open(markdown: string) {
  const doc = createDoc(markdown);
  const ed = new Editor({ extensions: docExtensions });
  const binding = new EditorBinding(doc, {
    readMarkdown: () => docJsonToMarkdown(ed.getJSON() as DocJSON),
    writeContent: (json) => ed.commands.setContent(json),
  });
  ed.commands.setContent(binding.derive(), { emitUpdate: false });
  ed.on("update", () => binding.editorChanged());
  editor = ed;
  return { ed, saved: () => getMarkdown(doc) };
}

/** The position just after `words` in the editor. */
function after(ed: Editor, words: string): number {
  let at = -1;
  ed.state.doc.descendants((node, pos) => {
    const i = node.isText ? node.text!.indexOf(words) : -1;
    if (at === -1 && i !== -1) at = pos + i + words.length;
  });
  return at;
}

describe("typing in the editor", () => {
  it("changes only the line it is in", () => {
    const { ed, saved } = open(FILE);
    ed.view.dispatch(ed.state.tr.insertText("!", after(ed, "last")));
    expect(saved()).toBe(`${FILE}!`);
  });

  it("beside or inside an escaped character is plain text", () => {
    const { ed, saved } = open("a \\*\\* b");
    ed.view.dispatch(ed.state.tr.insertText("x", after(ed, "**")));
    expect(saved()).toBe("a \\*\\*x b");
    ed.view.dispatch(ed.state.tr.insertText("y", after(ed, "*") ));
    expect(saved()).toBe("a \\*y\\*x b");
  });

  it("makes inline code bold without losing the code", () => {
    const { ed, saved } = open("run `npm` now");
    const end = after(ed, "npm");
    ed.chain().setTextSelection({ from: end - 3, to: end }).toggleBold().run();
    expect(saved()).toBe("run **`npm`** now");
  });
});
