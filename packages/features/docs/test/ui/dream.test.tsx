// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DocDream, VaultDream } from "@markbase/shared/docs";

// The Dream window follows a run while it is open and tells the shell when it
// ends; the button in a document's header moves it into and out of Knowledge.

const json = vi.fn<(path: string, init?: RequestInit) => Promise<VaultDream>>();
vi.mock("@markbase/shared/api-client", () => ({ api: { json: (path: string, init?: RequestInit) => json(path, init), request: (path: string) => request(path) } }));
/** The document list. */
const request = vi.fn<(path: string) => Promise<Response>>();
const failed = vi.fn();
vi.mock("sonner", () => ({ toast: { error: (m: string) => failed(m) } }));
const docFetch = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>();
vi.mock("../../src/ui/doc-client", () => ({ useDocFetch: () => docFetch }));

const { DreamDialog, dreamLine } = await import("../../src/ui/dream-dialog");
const { KnowledgeButton } = await import("../../src/ui/knowledge-button");
const { fetchDocList, invalidateDocLists } = await import("../../src/ui/doc-list-fetch");

const running = (done: number, total: number): VaultDream => ({ available: true, state: "running", startedAt: null, progress: { stage: "dream", done, total } });
const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

describe("the Dream window", () => {
  const onFiles = vi.fn();
  const onClose = vi.fn();
  const open = async () => {
    const view = render(<DreamDialog vault={{ id: "v1", name: "Work" }} onClose={onClose} onFiles={onFiles} />);
    await tick(0);
    return view;
  };
  const button = () => screen.getByRole("button", { name: /Dream/ }) as HTMLButtonElement;

  beforeEach(() => {
    vi.useFakeTimers();
    json.mockReset();
    onFiles.mockReset();
    onClose.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it("starts a dream, follows it, and says when its files are there", async () => {
    json.mockResolvedValueOnce({ available: true, state: "never" });
    await open();
    expect(screen.getByText("This vault has not been dreamt yet.")).toBeTruthy();
    await tick(10_000);
    expect(json).toHaveBeenCalledTimes(1);

    json.mockResolvedValueOnce(running(0, 3));
    fireEvent.click(button());
    await tick(0);
    expect(json).toHaveBeenLastCalledWith("/api/v1/vaults/v1/dream", { method: "POST" });
    expect(screen.getByText("Read 0 of 3 changed documents")).toBeTruthy();
    expect(button().disabled).toBe(true);

    json.mockResolvedValueOnce(running(2, 3));
    await tick(3000);
    expect(screen.getByText("Read 2 of 3 changed documents")).toBeTruthy();
    expect(onFiles).not.toHaveBeenCalled();

    json.mockResolvedValueOnce({ available: true, state: "idle", finishedAt: new Date().toISOString(), error: null });
    await tick(3000);
    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(button().disabled).toBe(false);
    await tick(10_000);
    expect(json).toHaveBeenCalledTimes(4);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("asks again after a failed ask, and says why a start failed", async () => {
    json.mockRejectedValueOnce(new Error("Offline"));
    await open();
    expect(screen.getByText("Offline")).toBeTruthy();
    json.mockResolvedValueOnce({ available: true, state: "never" });
    await tick(3000);
    expect(screen.queryByText("Offline")).toBeNull();
    json.mockRejectedValueOnce(new Error(""));
    fireEvent.click(button());
    await tick(0);
    await tick(10_000);
    expect(screen.getByText("Couldn't start the dream.")).toBeTruthy();
    expect(json).toHaveBeenCalledTimes(3);
  });

  it("says when there is no dream here, and drops an answer that comes after it closed", async () => {
    json.mockResolvedValueOnce({ available: false });
    const first = await open();
    expect(screen.getByText("The dream is not set up here.")).toBeTruthy();
    first.unmount();
    json.mockRejectedValueOnce(new Error(""));
    const second = await open();
    expect(screen.getByText("Couldn't ask how the dream is going.")).toBeTruthy();
    second.unmount();
    for (const late of [() => Promise.resolve(running(0, 1)), () => Promise.reject(new Error("Offline"))]) {
      json.mockImplementationOnce(() => new Promise((r) => setTimeout(r, 1000)).then(late));
      const closed = await open();
      closed.unmount();
      await tick(10_000);
    }
    expect(json).toHaveBeenCalledTimes(4);
  });

  it("puts each state in a line", () => {
    const line = (d: VaultDream) => (d.available ? dreamLine(d) : null);
    expect(line({ available: true, state: "idle", finishedAt: null, error: "Two documents could not be read." })).toBe("Two documents could not be read.");
    expect(line({ available: true, state: "idle", finishedAt: null, error: null })).toMatch(/up to date/);
    expect(line({ available: true, state: "running", startedAt: null, progress: null })).toBe("Getting ready");
    expect(line(running(3, 3))).toBe("Tidying the dream files");
  });
});

describe("a document's place in Knowledge", () => {
  const answer = (d: DocDream, status = 200) => Response.json(d, { status });
  const at = (path: string, written = false) => answer({ available: true, written, path });
  const show = () => render(<KnowledgeButton docId="d1" vaultId="v1" />);
  const LIST = "/api/v1/docs?vault=v1";
  beforeEach(() => {
    docFetch.mockReset();
    request.mockReset().mockImplementation(async () => Response.json({ docs: [] }));
    invalidateDocLists();
  });

  it("moves the document in with its folders, and back out to where it was", async () => {
    docFetch.mockResolvedValueOnce(at("notes/Fleet.md"));
    show();
    expect((await screen.findByTestId("knowledge-button")).title).toMatch(/^Personal\./);
    docFetch.mockResolvedValueOnce(Response.json({ ok: true }));
    fireEvent.click(screen.getByText("Move into Knowledge"));
    expect(await screen.findByText("Move out of Knowledge")).toBeTruthy();
    expect(screen.getByTestId("knowledge-button").title).toMatch(/^The dream reads this\./);
    expect(docFetch).toHaveBeenCalledWith("/api/v1/docs/d1", expect.objectContaining({ method: "PATCH", body: '{"path":"Knowledge/notes/Fleet.md"}' }));
    expect(request).toHaveBeenCalledWith(LIST);
    docFetch.mockResolvedValueOnce(Response.json({ ok: true }));
    request.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(screen.getByText("Move out of Knowledge"));
    expect(await screen.findByText("Move into Knowledge")).toBeTruthy();
    expect(docFetch).toHaveBeenCalledWith("/api/v1/docs/d1", expect.objectContaining({ body: '{"path":"notes/Fleet.md"}' }));
  });

  it("follows a move made in the tree", async () => {
    await fetchDocList(LIST);
    docFetch.mockResolvedValueOnce(at("Fleet.md"));
    show();
    await screen.findByText("Move into Knowledge");
    docFetch.mockResolvedValueOnce(at("Knowledge/Fleet.md"));
    act(() => invalidateDocLists());
    expect(await screen.findByText("Move out of Knowledge")).toBeTruthy();
  });

  it("stays as it was when the move is not saved", async () => {
    docFetch.mockResolvedValueOnce(at("Fleet.md"));
    show();
    const button = (await screen.findByTestId("knowledge-button")) as HTMLButtonElement;
    docFetch.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(button);
    await waitFor(() => expect(failed).toHaveBeenCalledWith("Couldn't move it. Try again."));
    await waitFor(() => expect(button.disabled).toBe(false));
    docFetch.mockResolvedValueOnce(Response.json({}, { status: 500 }));
    fireEvent.click(button);
    await waitFor(() => expect(docFetch).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(button.disabled).toBe(false));
    expect(screen.getByText("Move into Knowledge")).toBeTruthy();
  });

  it("says a file is the dream's own", async () => {
    docFetch.mockResolvedValueOnce(at("dream/fleet.md", true));
    show();
    expect(await screen.findByText("Written by dream")).toBeTruthy();
    expect(screen.queryByTestId("knowledge-button")).toBeNull();
  });

  it("shows nothing where there is no dream, or no answer", async () => {
    for (const reply of [() => Promise.resolve(answer({ available: false })), () => Promise.resolve(answer({ available: false }, 403)), () => Promise.reject(new Error("offline"))]) {
      docFetch.mockImplementationOnce(reply);
      const view = show();
      await act(async () => {});
      expect(view.container.innerHTML).toBe("");
      view.unmount();
    }
    docFetch.mockResolvedValueOnce(at("Fleet.md"));
    show().unmount();
    await act(async () => {});
  });
});
