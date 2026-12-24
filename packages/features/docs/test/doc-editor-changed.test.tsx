// @vitest-environment jsdom
import "./ui/setup";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { markdownToDoc, type DocConflict, type DocJSON, type UnitChange } from "@markbase/shared/docs";
import type { InlineChangesView } from "../src/ui/use-inline-changes";

// The editor with its revisions (track changes): marked in the text, with the
// bar that says what they are under it; with nothing to mark, neither. The
// CRDT binding, the vault's media and the agent roster are not what this is
// about and are mocked away.

vi.mock("../src/ui/use-crdt-sync", () => ({ useCrdtSync: () => ({ status: "synced" }) }));
vi.mock("../src/ui/use-vault-media", () => ({
  useVaultMedia: () => ({ lens: { toView: (s: string) => s, toStored: (s: string) => s }, version: 0, upload: async () => null, isVideo: () => false, ready: true }),
}));
vi.mock("@markbase/ui/use-agent-sessions", () => ({ useAgentSessions: () => ({ sessions: [], loading: false }) }));
vi.mock("../src/ui/ports", () => ({ useDocsPorts: () => ({ links: { open: () => {} }, crdt: null, localFile: null, vaults: null }) }));
vi.mock("../src/ui/use-doc-status", () => ({ useDocStatus: () => ({ available: false, status: null }) }));

const { DocEditor } = await import("../src/ui/doc-editor");

const MD = "# API\n\n1. Check.\n2. Roll back.\n\nThen wait.\n";
const doc = markdownToDoc(MD).toJSON() as DocJSON;
const unit = (index: number): UnitChange => ({ index, kind: "added", was: null, authors: [{ name: "Sam", agent: false }], edits: 1, churn: false });

function view(units: UnitChange[]): InlineChangesView {
  return {
    changes: { mode: units.length ? "inline" : "none", since: 1, from: { kind: "review" }, latest: 2, created: null, units, removed: [], total: 5 },
    marks: units.length ? { units, removed: [] } : null,
    shown: true,
    setShown: () => {},
    showRewrite: false,
    setShowRewrite: () => {},
    tracking: true,
    busy: false,
    error: null,
    review: async () => {},
    setTracking: async () => {},
  };
}

async function marked(): Promise<string[]> {
  await screen.findByText("Check.");
  // The block's own words, without the chip that sits after them.
  return [...document.querySelectorAll(".ProseMirror .doc-change")].map((n) => {
    const copy = n.cloneNode(true) as HTMLElement;
    copy.querySelectorAll(".doc-change-chip").forEach((c) => c.remove());
    return copy.textContent?.trim() ?? "";
  });
}

describe("DocEditor with its revisions", () => {
  it("marks the revised units, with the bar under the text", async () => {
    render(<DocEditor docId="d1" initialDoc={doc} seedMarkdown={MD} editable changes={{ view: view([unit(2)]) }} />);
    expect(await marked()).toEqual(["Roll back."]);
    expect(screen.getByTestId("changes-bar").textContent).toContain("1 revision");
    // Under the text, so its coming never moves the text down.
    const bar = screen.getByTestId("changes-bar");
    const text = document.querySelector(".ProseMirror")!;
    expect(text.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("marks nothing and shows no bar without revisions, and follows new ones", async () => {
    const { rerender } = render(<DocEditor docId="d1" initialDoc={doc} seedMarkdown={MD} editable />);
    expect(await marked()).toEqual([]);
    expect(screen.queryByTestId("changes-bar")).toBeNull();
    rerender(<DocEditor docId="d1" initialDoc={doc} seedMarkdown={MD} editable changes={{ view: view([unit(0), unit(3)]) }} />);
    expect(await marked()).toEqual(["API", "Then wait."]);
    rerender(<DocEditor docId="d1" initialDoc={doc} seedMarkdown={MD} editable changes={{ view: view([]) }} />);
    expect(await marked()).toEqual([]);
    expect(screen.queryByTestId("changes-bar")).toBeNull();
  });
});

describe("DocEditor with its conflicts", () => {
  it("marks them, and opens the other document at its passage", async () => {
    const open = vi.fn();
    const conflict: DocConflict = { id: "f1", quote: "Then **wait**.", reason: "", other: { id: "d2", title: "Runbook", quote: "Do *not* wait." }, newer: null, choices: [] };
    render(<DocEditor docId="d1" initialDoc={doc} seedMarkdown={MD} editable onOpenWikiLink={open} conflicts={{ conflicts: [conflict], choose: async () => {} }} />);
    fireEvent.click(await screen.findByRole("button", { name: "Conflicts with Runbook" }));
    expect(document.querySelector(".doc-conflict")!.textContent).toBe("Then wait.");
    fireEvent.click(await screen.findByRole("button", { name: "Runbook" }));
    expect(open).toHaveBeenCalledWith("d2", "current", "Do not wait.");
  });
});
