// @vitest-environment jsdom
import "./ui/setup";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { getMarkdown, markdownToDoc, setMarkdown, type DocJSON } from "@markbase/shared/docs";
import type { CrdtPort } from "../src/ui/ports";
import { withPorts } from "./ui/fakes";

// An agent saves a picture in the vault's folder and links it from a document
// that is open. The text arrives at once; the file is on the server only when
// the sync daemon has sent it. The picture has to show without a reload.

vi.mock("@markbase/ui/use-agent-sessions", () => ({ useAgentSessions: () => ({ sessions: [], loading: false }) }));

type Asset = { path: string; url: string; targets: string[] };
let assets: Asset[] = [];
const asked = vi.fn();
vi.mock("../src/ui/doc-client", async (original) => {
  const docFetch = async (path: string) => {
    if (!path.includes("/assets?doc=")) return Response.json({});
    asked();
    return Response.json({ assets });
  };
  return { ...(await original<typeof import("../src/ui/doc-client")>()), useDocFetch: () => docFetch };
});

const { DocEditor } = await import("../src/ui/doc-editor");

const shot = (token: number): Asset => ({
  path: "GEO/drafts/assets/shot.png",
  url: `https://s.example/object/abc?token=${token}`,
  targets: ["assets/shot.png"],
});

// The pool keeps the first ports it is given, so there is one for all.
const servers = new Map<string, Y.Doc>();
const pushes = new Map<string, (update: Uint8Array) => void>();
const crdt = {
  load: async (id: string) => Y.encodeStateAsUpdate(servers.get(id)!),
  loadNewer: async () => null,
  save: async () => {},
  onUpdate: (id: string, heard: (update: Uint8Array) => void) => {
    pushes.set(id, heard);
    return () => void pushes.delete(id);
  },
} as unknown as CrdtPort;

let opened = 0;
async function open(md: string): Promise<{ id: string; write: (md: string) => Promise<void> }> {
  const id = `late-${opened++}`;
  const server = new Y.Doc();
  setMarkdown(server, md);
  servers.set(id, server);
  render(withPorts({ crdt }, <DocEditor docId={id} vaultId="v1" initialDoc={markdownToDoc(md).toJSON() as DocJSON} seedMarkdown={md} editable />));
  await act(() => vi.advanceTimersByTimeAsync(500));
  await waitFor(() => expect(pushes.has(id)).toBe(true));
  return {
    id,
    write: async (next) => {
      setMarkdown(server, next);
      await act(async () => pushes.get(id)!(Y.encodeStateAsUpdate(server)));
    },
  };
}
const after = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const src = () => document.querySelector(".ProseMirror img:not(.ProseMirror-separator)")?.getAttribute("src");

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  assets = [];
  asked.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("an image added to an open document", () => {
  it("shows once its file has been sent, and the text keeps its path", async () => {
    const { id, write } = await open("Hello\n");
    await write("Hello\n\n![A shot](assets/shot.png)\n");
    await after(2_000);
    expect(src()).toBe("assets/shot.png"); // the file is not there yet
    assets = [shot(1)];
    await after(10_000);
    expect(src()).toBe(shot(1).url);
    expect(getMarkdown(servers.get(id)!)).toContain("![A shot](assets/shot.png)");

    // It shows, so nothing more is asked, whatever is written next.
    const times = asked.mock.calls.length;
    await write("Hello again\n\n![A shot](assets/shot.png)\n");
    await after(120_000);
    expect(asked).toHaveBeenCalledTimes(times);
  });

  it("keeps the URL of a picture that shows already when another one arrives", async () => {
    assets = [shot(1)];
    const { write } = await open("![A shot](assets/shot.png)\n");
    expect(src()).toBe(shot(1).url);
    assets = [shot(2), { path: "b.png", url: "https://s.example/object/b?token=2", targets: ["b.png"] }];
    await write("![A shot](assets/shot.png)\n\n![B](b.png)\n");
    await after(2_000);
    expect(document.querySelector('.ProseMirror img[src="https://s.example/object/b?token=2"]')).not.toBeNull();
    expect(src()).toBe(shot(1).url);
  });

  it("stops asking about a file that never comes, and never asks about one on the web", async () => {
    const { write } = await open("![w](https://x.example/a.png)\n");
    await after(120_000);
    expect(asked).toHaveBeenCalledTimes(1);
    await write("![gone](gone.png)\n");
    await after(200_000);
    expect(asked).toHaveBeenCalledTimes(7);
    await after(200_000);
    expect(asked).toHaveBeenCalledTimes(7);
  });
});
