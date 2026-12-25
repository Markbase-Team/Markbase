// @vitest-environment jsdom
import "./ui/setup";
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import { docSchema, docToMarkdown, markdownToDoc, type DocJSON } from "@markbase/shared/docs";

// Every markdown shortcut and formatting key, typed a character at a time into
// the real editor with all its extensions. What is saved must be the markdown,
// and the editor must already show what opening that file again would.

vi.mock("../src/ui/use-crdt-sync", () => ({ useCrdtSync: () => "live" }));
vi.mock("../src/ui/use-vault-media", () => ({
  useVaultMedia: () => ({ lens: undefined, version: 0, ready: true, upload: async () => null, isVideo: () => false }),
}));
vi.mock("@markbase/ui/use-agent-sessions", () => ({ useAgentSessions: () => ({ sessions: [], loading: false }) }));
vi.mock("../src/ui/ports", () => ({ useDocsPorts: () => ({ links: { openExternal: () => {} }, crdt: null, localFile: null, vaults: null }) }));

const { DocEditor } = await import("../src/ui/doc-editor");

// jsdom lays nothing out, and scrolling to the cursor asks where it is.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

afterEach(cleanup);

async function open(markdown = ""): Promise<Editor> {
  const initialDoc = markdownToDoc(markdown).toJSON() as DocJSON;
  render(<DocEditor docId="d1" vaultId="v1" initialDoc={initialDoc} seedMarkdown={markdown} editable />);
  return waitFor(() => {
    const editor = document.querySelector<HTMLElement & { editor?: Editor }>(".ProseMirror")?.editor;
    if (!editor) throw new Error("the editor is not mounted yet");
    return editor;
  });
}

function press(editor: Editor, key: string, modifiers: KeyboardEventInit = {}): boolean {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers });
  return editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, event) || undefined) ?? false;
}

/** Type as a person does: `\n` is Enter, `\t` Tab and `\b` Backspace. */
function type(editor: Editor, keys: string): void {
  const { view } = editor;
  for (const char of keys) {
    const { from, to, empty } = view.state.selection;
    if (char === "\n") press(editor, "Enter");
    else if (char === "\t") press(editor, "Tab");
    else if (char === "\b") {
      if (!press(editor, "Backspace")) view.dispatch(view.state.tr.delete(empty ? from - 1 : from, to));
    } else {
      const insert = () => view.state.tr.insertText(char, from, to);
      if (!view.someProp("handleTextInput", (handle) => handle(view, from, to, char, insert) || undefined)) view.dispatch(insert());
    }
  }
}

const docOf = (editor: Editor) => docSchema.nodeFromJSON(editor.getJSON());
const saved = (editor: Editor): string => docToMarkdown(docOf(editor));

/** The document's shape without what a reopened file adds: the empty last line, and how a character was typed. */
function shown(markdownOrEditor: string | Editor): string {
  const doc = typeof markdownOrEditor === "string" ? markdownToDoc(markdownOrEditor) : docOf(markdownOrEditor);
  return doc.toString().replace(/, paragraph\)$/, ")");
}

/** Typed, saved as. One string when the two are the same. */
type Case = string | [typed: string, savedAs: string];

function shortcuts(cases: Case[]): void {
  it.each(cases.map((c) => (typeof c === "string" ? [c, c] : c)))("%j is saved as %j", async (typed, savedAs) => {
    const editor = await open();
    type(editor, typed);
    expect(saved(editor)).toBe(savedAs);
    expect(shown(editor)).toBe(shown(savedAs));
  });
}

describe("typed at the start of a line", () => {
  shortcuts([
    "# a", "## a", "### a", "#### a", "##### a", "###### a",
    "- a", ["* a", "- a"], ["+ a", "- a"],
    "1. a", "3. a", ["1) a\nb", "1. a\n2. b"],
    "> a", "> - a", "> # a",
    ["---a", "---\n\na"], ["*** a", "---\n\na"], ["___ a", "---\n\na"],
    ["- a\nb\n\nc", "- a\n- b\n\nc"],
    ["- a\n\tb", "- a\n  - b"],
    // Not shortcuts.
    "#a", "a # b", "-a", "1.a",
  ]);
});

describe("to-dos", () => {
  shortcuts([
    ["[ ] a", "- [ ] a"], ["[] a", "- [ ] a"], ["[x] a", "- [x] a"], ["[X] a", "- [x] a"],
    "- [ ] a", "- [x] a", ["- [X] a", "- [x] a"], ["* [ ] a", "- [ ] a"], ["- [] a", "- [ ] a"],
    ["- [ ] a\nb", "- [ ] a\n- [ ] b"],
    ["- [ ] a\n\nb", "- [ ] a\n\nb"],
    // The marker typed again on a line that has one already.
    "- [ ] a\n- [ ] b",
    // One item of a list, with the others left as they are.
    ["- a\n[ ] b", "- a\n- [ ] b"],
    ["- a\n[ ] b\n- c", "- a\n- [ ] b\n- c"],
    ["[ ] a\n- b", "- [ ] a\n- b"],
    ["- a\n\t[ ] b", "- a\n  - [ ] b"],
    ["- [ ] a\n\t- b", "- [ ] a\n  - b"],
  ]);

  it("changes only the item in the middle of a list, with what is nested in it", async () => {
    const editor = await open("- a\n- b\n  - c\n- d");
    let at = 0;
    editor.state.doc.descendants((node, pos) => void (node.text === "b" && (at = pos)));
    editor.commands.setTextSelection(at);
    type(editor, "[x] ");
    expect(saved(editor)).toBe("- a\n- [x] b\n  - c\n- d");
    type(editor, "!");
    expect(saved(editor)).toBe("- a\n- [x] !b\n  - c\n- d");
  });
});

describe("code blocks", () => {
  shortcuts([
    ["```\na", "```\na\n```"], ["~~~\na", "```\na\n```"], ["``` a", "```\na\n```"],
    ...["ts", "c++", "py3", "TypeScript", "objective-c"].map((l): Case => [`\`\`\`${l}\na`, `\`\`\`${l}\na\n\`\`\``]),
    // Nothing in one is formatted.
    ["```\n**a** [b](c) # d", "```\n**a** [b](c) # d\n```"],
  ]);
});

describe("typed inside a line", () => {
  shortcuts([
    "**a** b", ["__a__ b", "**a** b"], "*a* b", ["_a_ b", "*a* b"], "~~a~~ b", "==a== b", "`a` b", "**a b** c",
    // Beside something other than a space.
    "(**a**) b", '"*a*" b', "x/**a**, b", "a**b**c", "你好**世界**好", "你好*世界*好", "你好~~世界~~好", "你好==世界==好", "你好`世界`好", "**注意：**好",
    // One inside another.
    "***a*** b", ["___a___ b", "***a*** b"], ["**_a_** b", "***a*** b"], ["_**a**_ b", "***a*** b"],
    "**a *b* c** d", "*a **b** c* d", ["~~**a**~~ b", "**~~a~~** b"], "**~~a~~** b", ["==**a**== b", "**==a==** b"], "**`a`** b", "**`a`**: b",
    // Several on a line, and in other blocks.
    "**a** **b** *c* `d` e", "# **a** b", "- **a**: b", "- [ ] **a** b", "> *a* b",
    // Code keeps what is in it, and one with a backtick in it waits for its own end.
    "`**a** b` c", "`a*b*c` d", "`[a](b)` c", ["``a`b`` c", "`` a`b `` c"], "$a_1$ and $b_2$ c",
    // Not formatting.
    "a * b * c", "2 * 3 = 6", "snake_case_name a", "**a *", "~a~ b", "a == b == c", "** a ** b",
  ]);

  it("ends with the closing mark: the next word is plain", async () => {
    for (const typed of ["**a**b", "*a*。", "~~a~~b", "==a==b", "`a`b", "[a](b.md)b", "**`a`**b"]) {
      const editor = await open();
      type(editor, typed);
      expect(docOf(editor).lastChild?.lastChild?.marks).toEqual([]);
      cleanup();
    }
  });

  it("leaves a character that was escaped in the file alone", async () => {
    const editor = await open("\\*a");
    editor.commands.setTextSelection(3);
    type(editor, "*");
    expect(saved(editor)).toBe("\\*a*");
    expect(editor.getText()).toBe("*a*");
  });

  it("finds its place after an image and a mention", async () => {
    const editor = await open("![](a.png) [@Claude](agent:1) x");
    editor.commands.focus("end");
    type(editor, " **b** c");
    expect(saved(editor)).toBe("![](a.png) [@Claude](agent:1) x **b** c");
    expect(shown(editor)).toContain('bold("b")');
  });
});

describe("links and images", () => {
  shortcuts([
    "[a](https://e.com) b", "[a](b.md) c", "see [a](https://e.com), b", "([a](https://e.com)) b", "你好[a](b.md)好",
    '[a](https://e.com "t") b', "[a b](https://e.com/x_(y)) c", "[a](https://e.com/*x*y) b", "[a [b] c](d.md) e",
    "[**a**](https://e.com) b", ["**[a](https://e.com)** b", "[**a**](https://e.com) b"], "[`a`](b.md) c", "- [ ] [a](b.md) c",
    "![a](https://e.com/a.png) b", "你![a](https://e.com/a.png)好", "![](a.png) b", "[![a](x.png)](https://e.com) b",
    // Not links.
    "[a] (b) c", "a (b) c", "[[a]] b", "[^1] b", "[a](javascript:alert) b",
  ]);

  it("links an address typed on its own, and not a file name", async () => {
    const editor = await open();
    type(editor, "README.md and e.com and https://e.com b");
    expect(saved(editor)).toBe("README.md and e.com and <https://e.com> b");
  });
});

describe("Backspace right after a shortcut", () => {
  it.each([
    ["**a**\b", "**a**"],
    ["(*a*\b", "(*a*"],
    ["[a](b.md)\b", "[a](b.md)"],
    ["- [ ] \b", "[ ] "],
  ])("%j puts back what was typed", async (typed, text) => {
    const editor = await open();
    type(editor, typed);
    expect(editor.getText().trim()).toBe(text.trim());
  });

  it.each(["# \ba", "- \ba", "1. \ba", "> \ba"])("%j leaves a plain line", async (typed) => {
    const editor = await open();
    type(editor, typed);
    expect(saved(editor)).toBe("a");
  });
});

describe("keys", () => {
  const shift = { shiftKey: true };
  const alt = { altKey: true };
  it.each<[key: string, modifiers: KeyboardEventInit, savedAs: string]>([
    ["b", {}, "**hello** world"],
    ["i", {}, "*hello* world"],
    ["e", {}, "`hello` world"],
    ["s", shift, "~~hello~~ world"],
    ["x", shift, "~~hello~~ world"],
    ["h", shift, "==hello== world"],
    ["7", shift, "1. hello world"],
    ["8", shift, "- hello world"],
    ["9", shift, "- [ ] hello world"],
    ["b", shift, "> hello world"],
    ...[1, 2, 3, 4, 5, 6].map((n): [string, KeyboardEventInit, string] => [String(n), alt, `${"#".repeat(n)} hello world`]),
    ["c", alt, "```\nhello world\n```"],
  ])("Mod+%s %j", async (key, modifiers, savedAs) => {
    const editor = await open("hello world");
    editor.commands.setTextSelection({ from: 1, to: 6 });
    expect(press(editor, key, { ctrlKey: true, ...modifiers })).toBe(true);
    expect(saved(editor)).toBe(savedAs);
    // Again takes it off. A heading's key and a code block's do too.
    press(editor, key, { ctrlKey: true, ...modifiers });
    expect(saved(editor)).toBe("hello world");
  });

  it("Mod+U changes nothing: markdown has no underline", async () => {
    const editor = await open("hello world");
    editor.commands.setTextSelection({ from: 1, to: 6 });
    expect(press(editor, "u", { ctrlKey: true })).toBe(true);
    expect(saved(editor)).toBe("hello world");
  });

  it("an underline pasted from another app is left behind", async () => {
    const editor = await open("kept");
    editor.commands.focus("end");
    editor.view.pasteHTML('<p><u>a</u> <span style="text-decoration: underline">b</span></p>', new Event("paste") as ClipboardEvent);
    expect(saved(editor)).toBe("kepta b");
  });

  it("Tab and Shift+Tab nest an item and bring it back", async () => {
    const editor = await open();
    type(editor, "- a\nb\t");
    expect(saved(editor)).toBe("- a\n  - b");
    press(editor, "Tab", shift);
    expect(saved(editor)).toBe("- a\n- b");
  });

  it("Enter starts a line when the slash menu has nothing to offer", async () => {
    const editor = await open();
    type(editor, "see /usr");
    await waitFor(() => expect(document.querySelector('[style*="z-index: 50"]')).not.toBeNull());
    type(editor, "\nb");
    expect(saved(editor)).toBe("see /usr\n\nb");
  });
});
