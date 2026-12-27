// @vitest-environment jsdom
import "./ui/setup";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import { docJsonToMarkdown, markdownToDoc, type DocJSON } from "@markbase/shared/docs";

// ⌘K opens the link box on what is selected, or on the word or link the cursor
// is in, and Enter links it.

vi.mock("../src/ui/use-crdt-sync", () => ({ useCrdtSync: () => "live" }));
vi.mock("../src/ui/use-vault-media", () => ({
  useVaultMedia: () => ({ lens: undefined, version: 0, ready: true, upload: async () => null, isVideo: () => false }),
}));
vi.mock("@markbase/ui/use-agent-sessions", () => ({ useAgentSessions: () => ({ sessions: [], loading: false }) }));
// One object for every render, as the real one is: effects depend on it.
const ports = { links: { openExternal: () => {} }, crdt: null, localFile: null, vaults: null };
vi.mock("../src/ui/ports", () => ({ useDocsPorts: () => ports }));

const { DocEditor } = await import("../src/ui/doc-editor");

// jsdom lays nothing out; the toolbar asks where the selection is.
Range.prototype.getClientRects = () => [new DOMRect()] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

afterEach(cleanup);

/** The editor on `markdown`, with the cursor (or a selection) at these positions. */
async function open(markdown: string, from: number, to = from, editable = true): Promise<Editor> {
  const initialDoc = markdownToDoc(markdown).toJSON() as DocJSON;
  render(<DocEditor docId="d1" vaultId="v1" initialDoc={initialDoc} seedMarkdown={markdown} editable={editable} />);
  const editor = await waitFor(() => {
    const found = document.querySelector<HTMLElement & { editor?: Editor }>(".ProseMirror")?.editor;
    if (!found) throw new Error("the editor is not mounted yet");
    return found;
  });
  editor.commands.setTextSelection({ from, to });
  return editor;
}

const pressK = (editor: Editor) => fireEvent.keyDown(editor.view.dom, { key: "k", ctrlKey: true });
const box = () => screen.findByPlaceholderText<HTMLInputElement>("https://…");
const saved = (editor: Editor) => docJsonToMarkdown(editor.getJSON() as DocJSON);

async function link(editor: Editor, address: string): Promise<void> {
  pressK(editor);
  const input = await box();
  fireEvent.change(input, { target: { value: address } });
  fireEvent.submit(input.form!);
}

describe("Mod+K", () => {
  it.each<[what: string, markdown: string, at: [number, number?], address: string, savedAs: string]>([
    ["the selection", "one two three", [1, 8], "https://e.com", "[one two](https://e.com) three"],
    ["the word the cursor is in", "one two three", [6], "https://e.com", "one [two](https://e.com) three"],
    ["the word the cursor is after", "one two", [8], "b.md", "one [two](b.md)"],
    ["a word of Chinese", "你好世界", [2], "b.md", "[你好](b.md)世界"],
    ["the link the cursor is in, with a new address", "[one two](a.md) x", [3], "b.md", "[one two](b.md) x"],
    ["nothing, so the address is its own text", "one  two", [5], "https://e.com", "one <https://e.com> two"],
    ["an address without https", "one", [2], "www.e.com", "[one](http://www.e.com)"],
    ["nothing typed, which takes the link off", "[one](a.md) x", [2], "", "one x"],
  ])("links %s", async (_what, markdown, at, address, savedAs) => {
    const editor = await open(markdown, ...at);
    await link(editor, address);
    expect(saved(editor)).toBe(savedAs);
  });

  it("shows the address a link has, ready to type over", async () => {
    pressK(await open("[one](a.md) x", 2));
    const input = await box();
    expect(input.value).toBe("a.md");
    expect(document.activeElement).toBe(input);
  });

  it("leaves the cursor after the link, and what is typed next out of it", async () => {
    const editor = await open("one two", 2);
    await link(editor, "b.md");
    editor.view.dispatch(editor.state.tr.insertText("!"));
    expect(saved(editor)).toBe("[one](b.md)! two");
  });

  it("Escape closes the box and changes nothing", async () => {
    const editor = await open("one two", 2);
    pressK(editor);
    fireEvent.keyDown(await box(), { key: "Escape" });
    await waitFor(() => expect(screen.queryByPlaceholderText("https://…")).toBeNull());
    expect(saved(editor)).toBe("one two");
  });

  it.each([
    ["a code block", "```\ncode\n```", true],
    ["a document that is read only", "one", false],
  ])("does nothing in %s", async (_where, markdown, editable) => {
    pressK(await open(markdown, 2, 2, editable));
    expect(screen.queryByPlaceholderText("https://…")).toBeNull();
  });

  it("the toolbar's button opens the box too, and Apply saves the address", async () => {
    const editor = await open("one two", 1);
    // The toolbar shows on a selection, in an editor with the focus.
    editor.commands.focus();
    editor.commands.setTextSelection({ from: 1, to: 4 });
    fireEvent.click(await screen.findByLabelText("Link (⌘/Ctrl+K)"));
    fireEvent.change(await box(), { target: { value: "b.md" } });
    fireEvent.click(screen.getByLabelText("Apply"));
    expect(saved(editor)).toBe("[one](b.md) two");
  });

  it("Remove link takes the link off and keeps its words", async () => {
    const editor = await open("[one](a.md) two", 1, 4);
    pressK(editor);
    await box();
    fireEvent.click(screen.getByLabelText("Remove link"));
    expect(saved(editor)).toBe("one two");
  });
});
