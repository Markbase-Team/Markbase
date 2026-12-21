// @vitest-environment jsdom
import "./ui/setup";
import { act, render, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DiffSegment, DocJSON } from "@markbase/shared/docs";

// A past version in the main area when the server archived it: it is not in
// the open Y.Doc, so the preview reads it, and restores it, through the API.
// A version the Y.Doc still holds is read there, with no request.

const fetchMock = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>();
vi.mock("../src/ui/doc-client", () => ({ useDocFetch: () => fetchMock }));

interface PreviewProps {
  title: string;
  diff: DiffSegment[] | null;
  docJson: DocJSON | null;
  onRestore: () => Promise<void>;
}
let preview: PreviewProps | null = null;
vi.mock("../src/ui/version-preview", () => ({
  VersionPreview: (props: PreviewProps) => {
    preview = props;
    return null;
  },
}));

const local = { diffAt: vi.fn(() => [{ value: "local", added: true, removed: false }]), docJsonAt: vi.fn(() => ({ type: "doc" })), restore: vi.fn(() => true), archived: 80 };
vi.mock("../src/ui/use-doc-versions", () => ({ useDocVersions: () => local }));

const { CrdtVersionPreview } = await import("../src/ui/crdt-version-preview");
const { useArchivedVersion } = await import("../src/ui/use-archived-version");

const SEGMENTS: DiffSegment[] = [{ value: "from the archive", added: true, removed: false }];
const DOC: DocJSON = { type: "doc", content: [{ type: "paragraph" }] };

function answer(path: string): Response {
  if (path.includes("/at?")) return Response.json({ doc_json: DOC });
  if (path.includes("/diff?")) return Response.json({ segments: SEGMENTS });
  return Response.json({ ok: true });
}

beforeEach(() => {
  preview = null;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (path) => answer(path));
  local.restore.mockClear();
});

describe("CrdtVersionPreview", () => {
  it("reads an archived version from the server and restores it there", async () => {
    const onBack = vi.fn();
    render(<CrdtVersionPreview docId="d1" index={3} canRestore onBack={onBack} />);
    await waitFor(() => expect(preview?.diff).toEqual(SEGMENTS));
    expect(preview?.title).toBe("Version 4");
    expect(preview?.docJson).toEqual(DOC);
    expect(fetchMock.mock.calls.map(([p]) => p)).toEqual(["/api/v1/docs/d1/at?version=3", "/api/v1/docs/d1/diff?from=2&to=3"]);

    await act(() => preview!.onRestore());
    expect(fetchMock).toHaveBeenLastCalledWith("/api/v1/docs/d1/restore", expect.objectContaining({ method: "POST", body: JSON.stringify({ version: 3 }) }));
    expect(onBack).toHaveBeenCalled();
    expect(local.restore).not.toHaveBeenCalled();
  });

  it("reads a version the document holds from the document, with no request", async () => {
    const onBack = vi.fn();
    render(<CrdtVersionPreview docId="d1" index={100} canRestore onBack={onBack} />);
    expect(preview?.diff).toEqual([{ value: "local", added: true, removed: false }]);
    await act(() => preview!.onRestore());
    expect(local.restore).toHaveBeenCalledWith(100);
    expect(onBack).toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stays on the version when the server will not restore it", async () => {
    fetchMock.mockImplementation(async (path) => (path.endsWith("/restore") ? new Response(null, { status: 500 }) : answer(path)));
    const onBack = vi.fn();
    render(<CrdtVersionPreview docId="d1" index={3} canRestore onBack={onBack} />);
    await act(() => preview!.onRestore());
    expect(onBack).not.toHaveBeenCalled();
  });
});

describe("useArchivedVersion", () => {
  it("asks nothing while not enabled", () => {
    const { result } = renderHook(() => useArchivedVersion("d1", 3, false));
    expect(result.current).toMatchObject({ diff: null, docJson: null, failed: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says when the version could not be read", async () => {
    fetchMock.mockImplementation(async (path) => (path.includes("/diff?") ? new Response(null, { status: 404 }) : answer(path)));
    const { result } = renderHook(() => useArchivedVersion("d1", 0, true));
    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(fetchMock.mock.calls[1][0]).toBe("/api/v1/docs/d1/diff?from=0&to=0");
  });

  it("fails on the first request too", async () => {
    fetchMock.mockImplementation(async (path) => (path.includes("/at?") ? new Response(null, { status: 500 }) : answer(path)));
    const { result } = renderHook(() => useArchivedVersion("d1", 2, true));
    await waitFor(() => expect(result.current.failed).toBe(true));
  });

  it("restores to false when the request does not reach the server", async () => {
    fetchMock.mockImplementation(async () => {
      throw new Error("offline");
    });
    const { result } = renderHook(() => useArchivedVersion("d1", 2, false));
    expect(await result.current.restore()).toBe(false);
  });

  it("shows nothing of a version it was moved away from", async () => {
    const { result, rerender, unmount } = renderHook(({ index }) => useArchivedVersion("d1", index, true), { initialProps: { index: 2 } });
    await waitFor(() => expect(result.current.diff).toEqual(SEGMENTS));
    const held: (() => void)[] = [];
    fetchMock.mockImplementation((path) => new Promise((resolve) => held.push(() => resolve(answer(path)))));
    rerender({ index: 5 });
    expect(result.current.diff).toBeNull();
    unmount();
    // Answers that arrive after it is gone are dropped.
    await act(async () => held.forEach((go) => go()));
    expect(held).toHaveLength(2);
  });
});
