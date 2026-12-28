// @vitest-environment jsdom
import "./ui/setup";
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import { markdownToDoc, type DocJSON } from "@markbase/shared/docs";

// A `[[wiki link]]` reads as a link: its brackets, and the target of one with
// an alias, are hidden until the selection touches it, and stay in the text.

vi.mock("../src/ui/use-crdt-sync", () => ({ useCrdtSync: () => ({ status: "synced" }) }));
vi.mock("../src/ui/use-vault-media", () => ({
  useVaultMedia: () => ({ lens: { toView: (s: string) => s, toStored: (s: string) => s }, version: 0, upload: async () => null, isVideo: () => false, ready: true }),
}));
vi.mock("@markbase/ui/use-agent-sessions", () => ({ useAgentSessions: () => ({ sessions: [], loading: false }) }));
vi.mock("../src/ui/ports", () => ({ useDocsPorts: () => ({ links: { open: () => {} }, crdt: null, localFile: null, vaults: null }) }));
vi.mock("../src/ui/use-doc-status", () => ({ useDocStatus: () => ({ available: false, status: null }) }));

const { DocEditor } = await import("../src/ui/doc-editor");
afterEach(cleanup);

async function show(md: string, editable = true) {
  const open = vi.fn();
  render(<DocEditor docId="d1" initialDoc={markdownToDoc(md).toJSON() as DocJSON} seedMarkdown={md} editable={editable} onOpenWikiLink={open} />);
  await waitFor(() => expect(document.querySelector(".ProseMirror .wikilink")).toBeTruthy());
  const { editor } = document.querySelector(".ProseMirror") as HTMLElement & { editor: Editor };
  /** What a reader sees of the first line. */
  const seen = () => {
    const line = document.querySelector(".ProseMirror p")!.cloneNode(true) as Element;
    line.querySelectorAll(".wikilink-syntax").forEach((el) => el.remove());
    return line.textContent;
  };
  const click = (pos: number, target: Element) =>
    editor.view.someProp("handleClick", (f) => f(editor.view, pos, Object.defineProperty(new MouseEvent("mouseup"), "target", { value: target })));
  return { editor, open, seen, click };
}

describe("DocEditor with a wiki link", () => {
  it("shows the name without its brackets, and the alias without the target", async () => {
    const { editor, seen } = await show("See the [[Beta FAQ]] and [[Plan|our plan]].\n");
    expect(seen()).toBe("See the Beta FAQ and our plan.");
    expect(editor.state.doc.textContent).toBe("See the [[Beta FAQ]] and [[Plan|our plan]].");
  });

  it("shows the syntax while the caret is on it, but never in a document one can only read", async () => {
    const { editor, seen } = await show("See the [[Beta FAQ]] now.\n");
    editor.commands.setTextSelection(12);
    expect(seen()).toBe("See the [[Beta FAQ]] now.");
    editor.commands.setTextSelection(2);
    expect(seen()).toBe("See the Beta FAQ now.");
    cleanup();
    expect((await show("[[Beta FAQ]] first.\n", false)).seen()).toBe("Beta FAQ first.");
  });

  it("opens on a click, and puts the caret after the brackets for a click past the end of the line", async () => {
    const { editor, open, click } = await show("See the [[Beta FAQ]]\n");
    const innerEnd = 1 + "See the [[Beta FAQ".length;
    click(innerEnd, document.querySelector(".ProseMirror p")!);
    expect(open).not.toHaveBeenCalled();
    expect(editor.state.selection.from).toBe(innerEnd + 2);
    click(innerEnd - 3, document.querySelector(".ProseMirror .wikilink")!);
    expect(open).toHaveBeenCalledWith("Beta FAQ", "current");
  });
});
