// @vitest-environment jsdom
import "./ui/setup";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { markdownToDoc, type DocJSON } from "@markbase/shared/docs";

// The editor with a flag's passage to keep marked while it is compared: marked
// and kept, found again as the text changes, and gone when there is none. The
// CRDT binding, the vault's media and the agent roster are mocked away.

vi.mock("../src/ui/use-crdt-sync", () => ({ useCrdtSync: () => ({ status: "synced" }) }));
vi.mock("../src/ui/use-vault-media", () => ({
  useVaultMedia: () => ({ lens: { toView: (s: string) => s, toStored: (s: string) => s }, version: 0, upload: async () => null, isVideo: () => false, ready: true }),
}));
vi.mock("@markbase/ui/use-agent-sessions", () => ({ useAgentSessions: () => ({ sessions: [], loading: false }) }));
vi.mock("../src/ui/ports", () => ({ useDocsPorts: () => ({ links: { open: () => {} }, crdt: null, localFile: null, vaults: null }) }));
vi.mock("../src/ui/use-doc-status", () => ({ useDocStatus: () => ({ available: false, status: null }) }));

const { DocEditor } = await import("../src/ui/doc-editor");

const MD = "# Secrets\n\nHub secrets are committed to this repo.\n\nThe deploy script reads them.\n";
const doc = markdownToDoc(MD).toJSON() as DocJSON;
const marked = () => [...document.querySelectorAll(".ProseMirror .flag-passage")].map((n) => n.textContent);

describe("DocEditor with a passage to keep marked", () => {
  it("marks the passage and keeps it, until there is none", async () => {
    const { rerender } = render(<DocEditor docId="d1" initialDoc={doc} seedMarkdown={MD} editable passage="secrets are committed" />);
    await screen.findByText(/deploy script/);
    await waitFor(() => expect(marked()).toEqual(["secrets are committed"]));
    // Still there later: not a flash.
    await new Promise((r) => setTimeout(r, 50));
    expect(marked()).toEqual(["secrets are committed"]);

    rerender(<DocEditor docId="d1" initialDoc={doc} seedMarkdown={MD} editable passage="The deploy script" />);
    await waitFor(() => expect(marked()).toEqual(["The deploy script"]));

    rerender(<DocEditor docId="d1" initialDoc={doc} seedMarkdown={MD} editable passage={null} />);
    await waitFor(() => expect(marked()).toEqual([]));
  });

  it("finds the passage again when the text changes, and marks nothing once it is gone", async () => {
    let editor: import("@tiptap/core").Editor | null = null;
    const ProseMirrorEditor = () => {
      const el = document.querySelector(".ProseMirror") as (HTMLElement & { editor?: import("@tiptap/core").Editor }) | null;
      return el?.editor ?? null;
    };
    render(<DocEditor docId="d1" initialDoc={doc} seedMarkdown={MD} editable passage="The deploy script" />);
    await waitFor(() => expect(marked()).toEqual(["The deploy script"]));
    editor = ProseMirrorEditor();
    expect(editor).not.toBeNull();

    // Text added before it: the mark moves with it.
    editor!.commands.insertContentAt(1, "New ");
    await waitFor(() => expect(marked()).toEqual(["The deploy script"]));

    // The passage rewritten: nothing to mark.
    editor!.commands.setContent(markdownToDoc("# Secrets\n\nSomething else.\n").toJSON());
    await waitFor(() => expect(marked()).toEqual([]));
  });
});
