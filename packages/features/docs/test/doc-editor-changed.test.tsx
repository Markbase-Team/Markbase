// @vitest-environment jsdom
import "./ui/setup";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { markdownToDoc, type DocJSON } from "@markbase/shared/docs";

// The editor with the timeline's answer: the units that changed since the
// last check carry the lime mark in the text, with a legend under it; with
// nothing to mark there is no legend. The CRDT binding, the vault's media and
// the agent roster are not what this is about and are mocked away.

vi.mock("../src/ui/use-crdt-sync", () => ({ useCrdtSync: () => ({ status: "synced" }) }));
vi.mock("../src/ui/use-vault-media", () => ({
  useVaultMedia: () => ({ lens: { toView: (s: string) => s, toStored: (s: string) => s }, version: 0, upload: async () => null, ready: true }),
}));
vi.mock("@markbase/ui/use-agent-sessions", () => ({ useAgentSessions: () => ({ sessions: [], loading: false }) }));
vi.mock("../src/ui/ports", () => ({ useDocsPorts: () => ({ links: { open: () => {} }, crdt: null, localFile: null, vaults: null }) }));
vi.mock("../src/ui/use-doc-status", () => ({ useDocStatus: () => ({ available: false, status: null }) }));

const { DocEditor } = await import("../src/ui/doc-editor");

const MD = "# API\n\n1. Check.\n2. Roll back.\n\nThen wait.\n";
const doc = markdownToDoc(MD).toJSON() as DocJSON;

async function marked(): Promise<string[]> {
  await screen.findByText("Check.");
  return [...document.querySelectorAll(".ProseMirror .doc-changed")].map((n) => n.textContent?.trim() ?? "");
}

describe("DocEditor with the timeline's answer", () => {
  it("marks the changed units and says since whose check", async () => {
    render(<DocEditor docId="d1" initialDoc={doc} seedMarkdown={MD} editable changedSince={{ blocks: [2], name: "Sam" }} />);
    expect(await marked()).toEqual(["Roll back."]);
    expect(screen.getByTestId("changed-legend").textContent).toContain("Changed since Sam checked it");
  });

  it("marks nothing and shows no legend without an answer, and follows a new one", async () => {
    const { rerender } = render(<DocEditor docId="d1" initialDoc={doc} seedMarkdown={MD} editable />);
    expect(await marked()).toEqual([]);
    expect(screen.queryByTestId("changed-legend")).toBeNull();
    rerender(<DocEditor docId="d1" initialDoc={doc} seedMarkdown={MD} editable changedSince={{ blocks: [0, 3], name: "Jessie" }} />);
    expect(await marked()).toEqual(["API", "Then wait."]);
    rerender(<DocEditor docId="d1" initialDoc={doc} seedMarkdown={MD} editable changedSince={{ blocks: [], name: "Jessie" }} />);
    expect(await marked()).toEqual([]);
    expect(screen.queryByTestId("changed-legend")).toBeNull();
  });
});
