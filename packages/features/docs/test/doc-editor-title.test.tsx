// @vitest-environment jsdom
import "./ui/setup";
import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import { emptyDocJson, markdownToDoc, type DocJSON } from "@markbase/shared/docs";

// The title above a document's text: shown only while the text does not open
// with one, and never for a moment above a text that does.

vi.mock("../src/ui/use-crdt-sync", () => ({ useCrdtSync: () => ({ status: "synced" }) }));
vi.mock("../src/ui/use-vault-media", () => ({
  useVaultMedia: () => ({ lens: { toView: (s: string) => s, toStored: (s: string) => s }, version: 0, upload: async () => null, isVideo: () => false, ready: true }),
}));
vi.mock("@markbase/ui/use-agent-sessions", () => ({ useAgentSessions: () => ({ sessions: [], loading: false }) }));
vi.mock("../src/ui/ports", () => ({ useDocsPorts: () => ({ links: {}, crdt: null, localFile: null, vaults: null }) }));
vi.mock("../src/ui/use-doc-status", () => ({ useDocStatus: () => ({ available: false, status: null }) }));

const { DocEditor } = await import("../src/ui/doc-editor");

const json = (markdown: string) => markdownToDoc(markdown).toJSON() as DocJSON;
const headings = () => screen.queryAllByRole("heading", { level: 1 }).map((h) => h.textContent);

async function show(seedMarkdown: string, initialDoc: DocJSON) {
  render(<DocEditor docId="d1" title="Dream release" initialDoc={initialDoc} seedMarkdown={seedMarkdown} editable />);
  await vi.waitFor(() => expect(document.querySelector(".ProseMirror")).not.toBeNull());
  return (document.querySelector(".ProseMirror") as HTMLElement & { editor: Editor }).editor;
}

describe("a document's title above its text", () => {
  it("shows for a text without one, and goes when the text gets its own", async () => {
    const editor = await show("Dreams are on.\n", json("Dreams are on.\n"));
    expect(headings()).toEqual(["Dream release"]);
    act(() => void editor.commands.setContent(json("# Dreams\n\nThey are on.\n"), { emitUpdate: false }));
    await vi.waitFor(() => expect(headings()).toEqual(["Dreams"]));
    act(() => void editor.commands.setContent(json("They are on.\n"), { emitUpdate: false }));
    await vi.waitFor(() => expect(headings()).toEqual(["Dream release"]));
  });

  it("goes by the saved text while the editor is still empty", async () => {
    await show("# Dream release\n\nDreams are on.\n", emptyDocJson());
    expect(headings()).toEqual([]);
  });
});
