// @vitest-environment jsdom
import "./ui/setup";
import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import { markdownToDoc, type DocJSON } from "@markbase/shared/docs";
import { LinkTitles } from "../src/ui/wiki-link";

// A `[[wiki link]]` in the editor: it reads as its document's title, opens it
// on a click, and stays a title wherever the caret is. The CRDT binding,
// the vault's media and the agent roster are mocked away.

vi.mock("../src/ui/use-crdt-sync", () => ({ useCrdtSync: () => ({ status: "synced" }) }));
vi.mock("../src/ui/use-vault-media", () => ({
  useVaultMedia: () => ({ lens: { toView: (s: string) => s, toStored: (s: string) => s }, version: 0, upload: async () => null, isVideo: () => false, ready: true }),
}));
vi.mock("@markbase/ui/use-agent-sessions", () => ({ useAgentSessions: () => ({ sessions: [], loading: false }) }));
vi.mock("../src/ui/ports", () => ({ useDocsPorts: () => ({ links: { open: () => {} }, crdt: null, localFile: null, vaults: null }) }));
vi.mock("../src/ui/use-doc-status", () => ({ useDocStatus: () => ({ available: false, status: null }) }));

const { DocEditor } = await import("../src/ui/doc-editor");

const MD = "Start. See [[birchwood-pricing]], [[birchwood-pricing|the prices]] and [[nowhere]]. `[[birchwood-pricing]]`\n";

describe("DocEditor with [[wiki links]]", () => {
  it("reads as the document's title, and opens it", () => {
    const open = vi.fn();
    const editor = (titles: Record<string, string>) => (
      <LinkTitles.Provider value={(name) => titles[name] ?? null}>
        <DocEditor docId="d1" initialDoc={markdownToDoc(MD).toJSON() as DocJSON} seedMarkdown={MD} editable onOpenWikiLink={open} />
      </LinkTitles.Provider>
    );
    const { rerender } = render(editor({}));
    const page = document.querySelector(".ProseMirror") as HTMLElement & { editor: Editor };
    const links = () => [...page.querySelectorAll<HTMLElement>(".wikilink")];
    const words = () => links().map((l) => l.textContent);
    expect(words()).toEqual(["[[birchwood-pricing]]", "[[birchwood-pricing|the prices]]", "[[nowhere]]"]);

    // The vault's list arrives, or a dream made the page.
    rerender(editor({ "birchwood-pricing": "Pricing and billing" }));
    expect(words()).toEqual(["Pricing and billing", "the prices", "[[nowhere]]"]);
    expect(page.querySelectorAll(".wikilink-source")).toHaveLength(2);

    // A press leaves the caret where it was, so the title is still there for the click.
    expect(fireEvent.mouseDown(links()[0])).toBe(false);
    fireEvent.click(links()[0]);
    expect(open).toHaveBeenLastCalledWith("birchwood-pricing", "current");
    fireEvent.click(links()[1], { metaKey: true });
    expect(open).toHaveBeenLastCalledWith("birchwood-pricing", "new");
    expect(open).toHaveBeenCalledTimes(2);
    fireEvent.click(page.querySelector("p")!);
    expect(open).toHaveBeenCalledTimes(2);

    // The caret never changes what is shown, and never stops in the hidden source.
    const text = page.editor.state.doc.textContent;
    const at = text.indexOf("[[");
    page.editor.commands.setTextSelection(at + 4);
    expect(words()).toEqual(["Pricing and billing", "the prices", "[[nowhere]]"]);
    expect(page.editor.state.selection.from).toBe(at + 1 + "[[birchwood-pricing]]".length);
    // Leftwards from after it: before it.
    page.editor.commands.setTextSelection(at + 4);
    expect(page.editor.state.selection.from).toBe(at + 1);
    // A name nothing has is there as typed, and a click on it still asks for it.
    const click = (pos: number) => page.editor.view.someProp("handleClick", (f) => f(page.editor.view, pos, new MouseEvent("click")));
    click(text.indexOf("[[nowhere") + 4);
    expect(open).toHaveBeenLastCalledWith("nowhere", "current");
    expect(open).toHaveBeenCalledTimes(3);
    expect(click(2)).toBeFalsy();
    // A click beside a title is not one on it. Past it, the caret goes after the hidden source; before it, it stays there.
    page.editor.view.posAtCoords = () => null; // jsdom has no layout
    page.editor.view.coordsAtPos = () => ({ left: 50, right: 50, top: 0, bottom: 10 });
    const beside = (pos: number, clientX: number) => {
      page.editor.commands.setTextSelection(1);
      fireEvent.mouseDown(page.querySelector("p")!);
      return page.editor.view.someProp("handleClick", (f) => f(page.editor.view, pos, new MouseEvent("click", { clientX })));
    };
    const from = at + 1;
    const to = from + "[[birchwood-pricing]]".length;
    for (const pos of [from, to - 1]) {
      beside(pos, 200);
      expect(page.editor.state.selection.from).toBe(to);
    }
    expect(beside(from, 48)).toBeFalsy();
    expect(open).toHaveBeenCalledTimes(3);
    page.editor.commands.setTextSelection(1);
    expect(page.editor.state.doc.textContent).toContain("See [[birchwood-pricing]], [[birchwood-pricing|the prices]]");

    // An arrow goes over a title in one step, and Shift selects it.
    const press = (key: string, shiftKey = false) => fireEvent.keyDown(page, { key, shiftKey });
    const ends = () => [page.editor.state.selection.anchor, page.editor.state.selection.head];
    page.editor.commands.setTextSelection(from);
    press("ArrowRight");
    expect(ends()).toEqual([to, to]);
    press("ArrowLeft", true);
    expect(ends()).toEqual([to, from]);
    press("ArrowRight");
    expect(ends()).toEqual([to, from]);

    // Delete before a title takes all of it.
    page.editor.commands.setTextSelection(from);
    fireEvent.keyDown(page, { key: "Delete" });
    expect(page.editor.state.doc.textContent).toContain("See , [[birchwood-pricing|the prices]]");
  });
});
