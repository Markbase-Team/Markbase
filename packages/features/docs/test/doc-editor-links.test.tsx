// @vitest-environment jsdom
import "./ui/setup";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import { markdownToDoc, type DocJSON } from "@markbase/shared/docs";

// A click on a link in a document, as the desktop app sees it: the page is not
// on the instance the documents live on, and says which one that is.

const openExternal = vi.fn();
const links = { openExternal, siteOrigin: async () => "https://markbase.so" };
vi.mock("../src/ui/use-crdt-sync", () => ({ useCrdtSync: () => ({ status: "synced" }) }));
vi.mock("../src/ui/use-vault-media", () => ({
  useVaultMedia: () => ({ lens: { toView: (s: string) => s, toStored: (s: string) => s }, version: 0, upload: async () => null, isVideo: () => false, ready: true }),
}));
vi.mock("@markbase/ui/use-agent-sessions", () => ({ useAgentSessions: () => ({ sessions: [], loading: false }) }));
vi.mock("../src/ui/ports", () => ({ useDocsPorts: () => ({ links, crdt: null, localFile: null, vaults: null }) }));
vi.mock("../src/ui/use-doc-status", () => ({ useDocStatus: () => ({ available: false, status: null }) }));

const { DocEditor } = await import("../src/ui/doc-editor");

const DOC = "https://markbase.so/dashboard/documents/d2";
const MD = `See [the plan](${DOC}) and [a site](https://example.com/).\n`;

async function show(props: { editable: boolean; open?: (...args: unknown[]) => void }) {
  render(<DocEditor docId="d1" initialDoc={markdownToDoc(MD).toJSON() as DocJSON} seedMarkdown={MD} editable={props.editable} onOpenWikiLink={props.open} />);
  await screen.findByText("the plan");
  const { view } = (document.querySelector(".ProseMirror") as HTMLElement & { editor: Editor }).editor;
  return (text: string, init: MouseEventInit = {}) =>
    view.someProp("handleClick", (f) => f(view, 6, Object.defineProperty(new MouseEvent("mouseup", init), "target", { value: screen.getByText(text) })));
}

describe("DocEditor's links", () => {
  beforeEach(() => openExternal.mockClear());

  it("opens a document's full link in Markbase, in a new tab with ⌘, and a website outside", async () => {
    const open = vi.fn();
    const click = await show({ editable: true, open });
    await waitFor(() => {
      click("the plan");
      expect(open).toHaveBeenLastCalledWith("/dashboard/documents/d2", "current", undefined);
    });
    click("the plan", { metaKey: true });
    expect(open).toHaveBeenLastCalledWith("/dashboard/documents/d2", "new", undefined);
    openExternal.mockClear();
    click("a site");
    expect(openExternal.mock.calls).toEqual([["https://example.com/"]]);
  });

  it("hands a document's link to the host where there are no tabs to open it in", async () => {
    const click = await show({ editable: true });
    click("the plan");
    expect(openExternal).toHaveBeenLastCalledWith(DOC);
  });

  it("keeps the browser from following a link as well in a document that is read-only, but follows Enter", async () => {
    const open = vi.fn();
    await show({ editable: false, open });
    await new Promise((r) => setTimeout(r)); // the instance's address arrives
    // fireEvent answers false when the default was prevented.
    expect(fireEvent.click(screen.getByText("the plan"), { detail: 1 })).toBe(false);
    expect(open).not.toHaveBeenCalled();
    expect(fireEvent.click(screen.getByText("the plan"), { detail: 0 })).toBe(false);
    expect(open).toHaveBeenCalledWith("/dashboard/documents/d2", "current", undefined);
    expect(fireEvent.click(screen.getByText("the plan"), { detail: 1, shiftKey: true })).toBe(true);
  });
});
