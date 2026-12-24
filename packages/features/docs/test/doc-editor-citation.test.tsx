// @vitest-environment jsdom
import "./ui/setup";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import { markdownToDoc, type DocJSON } from "@markbase/shared/docs";
import { findCitations } from "../src/ui/citation-chip";

// A click on a citation's chip opens the cited document and hands over its
// quote, so the passage can be shown; a plain link to a document hands over
// none. The CRDT binding, the vault's media and the agent roster are mocked away.

vi.mock("../src/ui/use-crdt-sync", () => ({ useCrdtSync: () => ({ status: "synced" }) }));
vi.mock("../src/ui/use-vault-media", () => ({
  useVaultMedia: () => ({ lens: { toView: (s: string) => s, toStored: (s: string) => s }, version: 0, upload: async () => null, isVideo: () => false, ready: true }),
}));
vi.mock("@markbase/ui/use-agent-sessions", () => ({ useAgentSessions: () => ({ sessions: [], loading: false }) }));
vi.mock("../src/ui/ports", () => ({ useDocsPorts: () => ({ links: { open: () => {} }, crdt: null, localFile: null, vaults: null }) }));
vi.mock("../src/ui/use-doc-status", () => ({ useDocStatus: () => ({ available: false, status: null }) }));

const { DocEditor } = await import("../src/ui/doc-editor");

const MD = 'Eval host. [GPU machines](infra/gpus.md): "eval host: H200" and [notes](notes.md).\n';

describe("DocEditor with a citation", () => {
  it("opens the cited document with its quote, and a plain link with none", async () => {
    const open = vi.fn();
    render(<DocEditor docId="d1" initialDoc={markdownToDoc(MD).toJSON() as DocJSON} seedMarkdown={MD} editable onOpenWikiLink={open} />);
    const chip = await screen.findByText("GPU machines");
    const editor = (document.querySelector(".ProseMirror") as HTMLElement & { editor: Editor }).editor;
    const click = (target: Element, pos: number) =>
      editor.view.someProp("handleClick", (f) => f(editor.view, pos, Object.defineProperty(new MouseEvent("click"), "target", { value: target })));

    const [c] = findCitations(editor.state.doc);
    click(chip, c.linkFrom + 1);
    expect(open).toHaveBeenLastCalledWith("infra/gpus.md", "current", "eval host: H200");

    click(screen.getByText("notes"), c.quoteTo + 6);
    expect(open).toHaveBeenLastCalledWith("notes.md", "current", undefined);
  });
});
