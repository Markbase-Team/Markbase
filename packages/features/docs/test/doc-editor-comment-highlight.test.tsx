// @vitest-environment jsdom
import "./ui/setup";
import { act, render, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { addComment, createDoc, getMarkdown, markdownToDoc, mergeSnapshot, restore, setMarkdown, snapshot, type DocJSON } from "@markbase/shared/docs";
import type { CrdtPort } from "../src/ui/ports";

// A comment's highlight in the open editor, when an agent or the file on disk
// changes the document: the editor's whole content is replaced then, so the
// highlight has to be put back where the passage is now.

const cloud = vi.hoisted(() => ({ state: new Uint8Array() as Uint8Array }));
vi.mock("../src/ui/ports", async (original) => {
  const crdt: CrdtPort = {
    load: async () => cloud.state,
    loadNewer: async () => cloud.state,
    has: async () => true,
    save: async (_id, bytes) => void (cloud.state = mergeSnapshot(cloud.state, bytes).state),
    onUpdate: () => () => {},
    onRefresh: () => () => {},
  };
  const ports = { crdt, localFile: null, links: { open: () => {} }, vaults: null };
  return { ...(await original<object>()), useDocsPorts: () => ports };
});
vi.mock("../src/ui/use-vault-media", () => ({
  useVaultMedia: () => ({ lens: undefined, version: 0, upload: async () => null, isVideo: () => false, ready: true }),
}));
vi.mock("@markbase/ui/use-agent-sessions", () => ({ useAgentSessions: () => ({ sessions: [], loading: false }) }));
vi.mock("../src/ui/use-doc-status", () => ({ useDocStatus: () => ({ available: false, status: null }) }));

const { DocEditor } = await import("../src/ui/doc-editor");

const MD = "First line.\n\nThe invite page is ready to share.\n";

const highlighted = () => [...document.querySelectorAll(".ProseMirror .comment-highlight")].map((n) => n.textContent);

async function agentEdits(from: string, to: string): Promise<void> {
  const doc = restore(cloud.state);
  setMarkdown(doc, getMarkdown(doc).replace(from, to));
  cloud.state = mergeSnapshot(cloud.state, snapshot(doc)).state;
  await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
  await waitFor(() => expect(document.querySelector(".ProseMirror")!.textContent).toContain(to));
}

describe("a comment's highlight, when the document changes from outside", () => {
  it("stays on its passage, wherever and however the passage now reads", async () => {
    const seed = createDoc(MD);
    const from = MD.indexOf("The invite");
    addComment(seed, { from, to: from + "The invite page is ready to share.".length, body: "Is it?", author: { name: "Sam" } });
    cloud.state = snapshot(seed);
    render(<DocEditor docId="h1" initialDoc={markdownToDoc(MD).toJSON() as DocJSON} seedMarkdown={MD} editable />);
    await waitFor(() => expect(highlighted()).toEqual(["The invite page is ready to share."]));

    await agentEdits("First line.", "A longer first line, by an agent.");
    await waitFor(() => expect(highlighted()).toEqual(["The invite page is ready to share."]));

    await agentEdits("invite page", "invite link");
    await waitFor(() => expect(highlighted()).toEqual(["The invite link is ready to share."]));
  });
});
