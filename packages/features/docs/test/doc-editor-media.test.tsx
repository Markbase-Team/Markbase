// @vitest-environment jsdom
import "./ui/setup";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Slice } from "@tiptap/pm/model";
import type { Editor } from "@tiptap/core";
import { markdownToDoc, type DocJSON } from "@markbase/shared/docs";

// Pasting or dropping a video into the editor: uploaded like an image, inserted
// as the same image node, drawn as a player. Files that are neither are left to
// ProseMirror. The CRDT binding and the agent roster are mocked away; the vault's
// media is a stub that "uploads" to a signed URL the registry calls a video.

const VIDEO_URL = "https://s.example/sign/v/abc?token=1";
const uploads: string[] = [];
vi.mock("../src/ui/use-crdt-sync", () => ({ useCrdtSync: () => ({ status: "synced" }) }));
vi.mock("../src/ui/use-vault-media", () => ({
  useVaultMedia: () => ({
    lens: { toEditor: (s: string) => s, toStorage: (s: string) => s },
    version: 0,
    ready: true,
    upload: async (f: File) => {
      uploads.push(f.name);
      return f.type.startsWith("video/") ? VIDEO_URL : "https://s.example/sign/v/img?token=1";
    },
    isVideo: (src: string) => src === VIDEO_URL,
  }),
}));
vi.mock("@markbase/ui/use-agent-sessions", () => ({ useAgentSessions: () => ({ sessions: [], loading: false }) }));
vi.mock("../src/ui/ports", () => ({ useDocsPorts: () => ({ links: { open: () => {} }, crdt: null, localFile: null, vaults: null }) }));
vi.mock("../src/ui/use-doc-status", () => ({ useDocStatus: () => ({ available: false, status: null }) }));

const { DocEditor } = await import("../src/ui/doc-editor");

const MD = "Some text.\n";
const doc = markdownToDoc(MD).toJSON() as DocJSON;

async function mounted(): Promise<Editor> {
  render(<DocEditor docId="d1" vaultId="v1" initialDoc={doc} seedMarkdown={MD} editable />);
  await screen.findByText(/Some text/);
  const dom = document.querySelector(".ProseMirror") as HTMLElement & { editor?: Editor };
  await waitFor(() => expect(dom.editor).toBeTruthy());
  return dom.editor!;
}

/** A paste or drop event carrying these files; jsdom has no DataTransfer. */
function paste(files: File[] | null): ClipboardEvent {
  const event = new Event("paste") as ClipboardEvent;
  Object.defineProperty(event, "clipboardData", { value: files && { files } });
  return event;
}
function drop(files: File[]): DragEvent {
  const event = new Event("drop") as DragEvent;
  Object.defineProperty(event, "dataTransfer", { value: { files } });
  return event;
}

describe("DocEditor paste and drop of media", () => {
  it("uploads a pasted video and plays it", async () => {
    uploads.length = 0;
    const editor = await mounted();
    const { view } = editor;
    const clip = new File(["x"], "clip.mp4", { type: "video/mp4" });
    const handled = view.someProp("handlePaste", (f) => f(view, paste([clip]), Slice.empty));
    expect(handled).toBe(true);
    await waitFor(() => expect(document.querySelector(".ProseMirror video.doc-video")).not.toBeNull());
    expect(uploads).toEqual(["clip.mp4"]);
    expect(document.querySelector(".ProseMirror video")?.getAttribute("src")).toBe(VIDEO_URL);
  });

  it("uploads a dropped video, and leaves other files to ProseMirror", async () => {
    uploads.length = 0;
    const editor = await mounted();
    const { view } = editor;
    const mov = new File(["x"], "Screen Recording.mov", { type: "video/quicktime" });
    vi.spyOn(view, "posAtCoords").mockReturnValue({ pos: 1, inside: 0, affinity: 0 }); // jsdom has no layout
    expect(view.someProp("handleDrop", (f) => f(view, drop([mov]), Slice.empty, false))).toBe(true);
    await waitFor(() => expect(uploads).toEqual(["Screen Recording.mov"]));

    const pdf = new File(["x"], "a.pdf", { type: "application/pdf" });
    expect(view.someProp("handleDrop", (f) => f(view, drop([pdf]), Slice.empty, false))).toBeFalsy();
    expect(view.someProp("handlePaste", (f) => f(view, paste(null), Slice.empty))).toBeFalsy();
  });
});
