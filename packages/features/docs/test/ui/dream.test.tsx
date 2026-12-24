// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DocDream, DreamRunners, VaultDream } from "@markbase/shared/docs";

// The Dream window follows a run while it is open and tells the shell when it
// ends; the button in a document's header moves it into and out of Private.

const json = vi.fn<(path: string, init?: RequestInit) => Promise<VaultDream>>();
vi.mock("@markbase/shared/api-client", () => ({ api: { json: (path: string, init?: RequestInit) => json(path, init), request: (path: string) => request(path) } }));
/** The document list. */
const request = vi.fn<(path: string) => Promise<Response>>();
const failed = vi.fn();
vi.mock("sonner", () => ({ toast: { error: (m: string) => failed(m) } }));
const docFetch = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>();
vi.mock("../../src/ui/doc-client", () => ({ useDocFetch: () => docFetch }));

const { DreamDialog, dreamLine, usualRunner } = await import("../../src/ui/dream-dialog");
const { KnowledgeButton } = await import("../../src/ui/knowledge-button");
const { fetchDocList, invalidateDocLists } = await import("../../src/ui/doc-list-fetch");

const running = (done: number, total: number): VaultDream => ({ available: true, runners: null, agent: null, state: "running", startedAt: null, progress: { stage: "dream", done, total } });
/** What a dream can run on: every agent's trouble, unless it has none here. */
const runnersWith = (problems: { [agent: string]: string | null } = {}, server = true): DreamRunners => ({
  server,
  computer: Object.keys(problems).length > 0,
  agents: (["claude-code", "codex"] as const).map((agent) => ({ agent, problem: agent in problems ? problems[agent]! : "Not on your computer" })),
});
const SERVER = runnersWith();
const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

describe("the Dream window", () => {
  const onFiles = vi.fn();
  const onClose = vi.fn();
  const open = async () => {
    const view = render(<DreamDialog vault={{ id: "v1", name: "Work" }} onClose={onClose} onFiles={onFiles} />);
    await tick(0);
    return view;
  };
  const button = () => screen.getByRole("button", { name: /dream/i }) as HTMLButtonElement;

  beforeEach(() => {
    vi.useFakeTimers();
    json.mockReset();
    request.mockReset().mockImplementation(async () => Response.json({ docs: [{ path: "a.md" }, { path: null }, { path: "Private/b.md" }, { path: "dream/c.md" }] }));
    invalidateDocLists();
    onFiles.mockReset();
    onClose.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it("starts a dream, follows it, and says when its files are there", async () => {
    json.mockImplementation(async () => ({ available: true, runners: SERVER, state: "never" }));
    await open();
    // Before anything is read: how much would be, and how to keep a file out.
    expect(request).toHaveBeenCalledWith("/api/v1/docs?vault=v1");
    expect(screen.getByTestId("first-dream").textContent).toMatch(/everything in Knowledge: 2 files.*never reads Private: 1 file\./);
    fireEvent.click(screen.getByText("Not yet"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(json).toHaveBeenLastCalledWith("/api/v1/vaults/v1/dream?agents=ask", { cache: "no-store" });
    // A few more asks, while the computers say what they have, and then none.
    for (let i = 0; i < 10; i++) await tick(3000);
    expect(json).toHaveBeenCalledTimes(6);
    expect(json).toHaveBeenLastCalledWith("/api/v1/vaults/v1/dream", { cache: "no-store" });

    json.mockResolvedValueOnce(running(0, 3));
    fireEvent.click(button());
    await tick(0);
    expect(json).toHaveBeenLastCalledWith("/api/v1/vaults/v1/dream", { method: "POST", body: '{"agent":null}' });
    expect(screen.getByText("Read 0 of 3 changed documents")).toBeTruthy();
    expect(button().disabled).toBe(true);

    json.mockResolvedValueOnce(running(2, 3));
    await tick(3000);
    expect(screen.getByText("Read 2 of 3 changed documents")).toBeTruthy();
    expect(onFiles).not.toHaveBeenCalled();

    json.mockResolvedValueOnce({ available: true, runners: SERVER, agent: null, state: "idle", finishedAt: new Date().toISOString(), error: null });
    await tick(3000);
    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(button().disabled).toBe(false);
    await tick(10_000);
    expect(json).toHaveBeenCalledTimes(9);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("says how far comparing the documents is", () => {
    const at = (stage: "dream" | "lint" | "check", done: number) => dreamLine({ available: true, runners: null, agent: null, state: "running", startedAt: null, progress: { stage, done, total: 3 } });
    expect(at("check", 1)).toBe("Compared 1 of 3 changed documents");
    expect(at("check", 3)).toBe("Saving what it found");
    expect(at("lint", 1)).toBe("Tidying the dream files");
  });

  it("asks again after a failed ask, and says why a start failed", async () => {
    json.mockRejectedValueOnce(new Error("Offline"));
    request.mockRejectedValue(new Error("Offline"));
    await open();
    expect(screen.getByText("Offline")).toBeTruthy();
    json.mockResolvedValue({ available: true, runners: SERVER, state: "never" });
    await tick(3000);
    expect(screen.queryByText("Offline")).toBeNull();
    // The list did not come either: the words without the numbers.
    expect(screen.getByTestId("first-dream").textContent).toMatch(/everything in Knowledge\. .*never reads Private\./);
    json.mockRejectedValueOnce(new Error(""));
    fireEvent.click(button());
    await tick(0);
    await tick(10_000);
    expect(screen.getByText("Couldn't start the dream.")).toBeTruthy();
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

  it("counts the files there are now, not the ones in a list read before", async () => {
    json.mockResolvedValue({ available: true, state: "never", runners: SERVER });
    invalidateDocLists();
    request.mockResolvedValueOnce(Response.json({ docs: [] }));
    await fetchDocList("/api/v1/docs?vault=v1");
    await open();
    expect(screen.getByTestId("first-dream").textContent).toMatch(/everything in Knowledge: 2 files/);
  });

  it("offers an agent that can't be used only as disabled, with why", async () => {
    json.mockResolvedValue({ available: true, state: "never", runners: runnersWith({ "claude-code": null, codex: "Needs an update" }) });
    await open();
    fireEvent.keyDown(screen.getByTestId("dream-runs-on"), { key: "Enter" });
    await tick(0);
    const codex = screen.getAllByRole("option")[1]!;
    expect(codex.textContent).toBe("CodexNeeds an update");
    expect(codex.getAttribute("aria-disabled")).toBe("true");
  });

  it("goes on asking however often it fails the same way", async () => {
    json.mockResolvedValueOnce(running(0, 3)).mockRejectedValue(new Error("Offline"));
    await open();
    for (let i = 0; i < 5; i++) await tick(3000);
    expect(json).toHaveBeenCalledTimes(6);
  });

  it("asks for the sign-in of an agent that needs one, and goes on once it is there", async () => {
    const signedOut: DreamRunners = { server: true, computer: true, agents: [{ agent: "claude-code", problem: "Not signed in", signIn: true }, { agent: "codex", problem: "Needs an update" }] };
    json.mockImplementation(async () => ({ available: true, state: "never", runners: signedOut }));
    await open();
    expect(screen.queryByTestId("dream-sign-in")).toBeNull();
    fireEvent.keyDown(screen.getByTestId("dream-runs-on"), { key: "Enter" });
    await tick(0);
    fireEvent.keyDown(screen.getAllByRole("option")[0]!, { key: "Enter" });
    await tick(0);
    expect(screen.getByTestId("dream-sign-in").textContent).toContain("claude auth login");
    // It keeps asking the computer, for some minutes, and then when the person says so.
    for (let i = 0; i < 150; i++) await tick(3000);
    const asked = json.mock.calls.length;
    expect(asked).toBeGreaterThan(90);
    await tick(60_000);
    expect(json).toHaveBeenCalledTimes(asked);
    fireEvent.click(screen.getByText("I've signed in"));
    await tick(0);
    expect((screen.getByText("Checking") as HTMLButtonElement).disabled).toBe(true);
    await tick(6000);
    json.mockResolvedValue({ available: true, state: "never", runners: runnersWith({ "claude-code": null }) });
    fireEvent.click(screen.getByText("I've signed in"));
    await tick(0);
    expect(json).toHaveBeenLastCalledWith("/api/v1/vaults/v1/dream?agents=ask", { cache: "no-store" });
    expect(screen.queryByTestId("dream-sign-in")).toBeNull();
    fireEvent.click(screen.getByText("Start the first dream"));
    await tick(0);
    expect(json).toHaveBeenCalledWith("/api/v1/vaults/v1/dream", { method: "POST", body: '{"agent":"claude-code"}' });
  });

  it("runs on the agent that is picked, and says which it runs on", async () => {
    json.mockResolvedValue({ available: true, state: "never", runners: runnersWith({ "claude-code": null, codex: null }) });
    await open();
    const picker = screen.getByTestId("dream-runs-on");
    expect(picker.textContent).toBe("Claude Code");
    fireEvent.keyDown(picker, { key: "Enter" });
    await tick(0);
    const options = screen.getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(["Claude Code", "Codex", "Markbase"]);
    fireEvent.keyDown(options[1]!, { key: "Enter" });
    await tick(0);
    expect(picker.textContent).toBe("Codex");
    json.mockResolvedValue({ available: true, state: "running", agent: "codex", runners: null, startedAt: null, progress: null });
    fireEvent.click(button());
    await tick(0);
    expect(json).toHaveBeenLastCalledWith("/api/v1/vaults/v1/dream", { method: "POST", body: '{"agent":"codex"}' });
    expect(screen.getByText("Runs on Codex. Keep Markbase open on your computer.")).toBeTruthy();
    expect(screen.queryByTestId("dream-runs-on")).toBeNull();
  });

  it("cannot start with nothing to run on, and drops a pick that stopped working", async () => {
    json.mockResolvedValue({ available: true, state: "never", runners: runnersWith({}, false) });
    await open();
    expect(screen.getByText("Open Markbase on your computer to use its agents.")).toBeTruthy();
    expect(screen.getByTestId("dream-runs-on").textContent).toBe("Pick an agent");
    expect(button().disabled).toBe(true);
    json.mockResolvedValue({ available: true, state: "never", runners: runnersWith({ codex: null }, false) });
    await tick(3000);
    expect(screen.getByTestId("dream-runs-on").textContent).toBe("Codex");
    expect(button().disabled).toBe(false);
  });

  it("goes on with what the last dream ran on, while that works", () => {
    const usual = (agent: "codex" | null, runners: DreamRunners | null) => usualRunner({ available: true, state: "idle", agent, finishedAt: null, error: null, runners });
    expect(usual("codex", runnersWith({ "claude-code": null, codex: null }))).toBe("codex");
    expect(usual("codex", runnersWith({ "claude-code": null, codex: "Needs an update" }))).toBe("claude-code");
    expect(usual(null, runnersWith({ "claude-code": null }))).toBe("server");
    expect(usual(null, runnersWith({ "claude-code": null }, false))).toBe("claude-code");
    expect(usual("codex", runnersWith())).toBe("server");
    expect(usual("codex", null)).toBeNull();
  });

  it("puts each state in a line", () => {
    const line = (d: VaultDream) => (d.available ? dreamLine(d) : null);
    expect(line({ available: true, runners: SERVER, agent: null, state: "idle", finishedAt: null, error: "Two documents could not be read." })).toBe("Two documents could not be read.");
    expect(line({ available: true, runners: SERVER, state: "never" })).toBe("Nothing has been read yet.");
    expect(line({ available: true, runners: SERVER, agent: null, state: "idle", finishedAt: null, error: null })).toMatch(/up to date/);
    expect(line({ available: true, runners: null, agent: null, state: "running", startedAt: null, progress: null })).toBe("Getting ready");
    expect(line(running(3, 3))).toBe("Tidying the dream files");
  });
});

describe("a document's place in Private", () => {
  const answer = (d: DocDream, status = 200) => Response.json(d, { status });
  const at = (path: string, written = false) => answer({ available: true, written, id: "d1", path, kind: "personal", mine: true });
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
    expect((await screen.findByTestId("knowledge-button")).title).toMatch(/^The dream reads this\./);
    docFetch.mockResolvedValueOnce(Response.json({ ok: true }));
    fireEvent.click(screen.getByText("Move to Private"));
    expect(await screen.findByText("Move to Knowledge")).toBeTruthy();
    expect(screen.getByTestId("knowledge-button").title).toMatch(/^Not read by the dream\./);
    expect(docFetch).toHaveBeenCalledWith("/api/v1/docs/d1", expect.objectContaining({ method: "PATCH", body: '{"path":"Private/notes/Fleet.md"}' }));
    expect(request).toHaveBeenCalledWith(LIST);
    docFetch.mockResolvedValueOnce(Response.json({ ok: true }));
    request.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(screen.getByText("Move to Knowledge"));
    expect(await screen.findByText("Move to Private")).toBeTruthy();
    expect(docFetch).toHaveBeenCalledWith("/api/v1/docs/d1", expect.objectContaining({ body: '{"path":"notes/Fleet.md"}' }));
  });

  it("follows a move made in the tree", async () => {
    await fetchDocList(LIST);
    docFetch.mockResolvedValueOnce(at("Fleet.md"));
    show();
    await screen.findByText("Move to Private");
    docFetch.mockResolvedValueOnce(at("Private/Fleet.md"));
    act(() => invalidateDocLists());
    expect(await screen.findByText("Move to Knowledge")).toBeTruthy();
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
    expect(screen.getByText("Move to Private")).toBeTruthy();
  });

  it("moves the document, when what is open is its second tab", async () => {
    docFetch.mockResolvedValueOnce(answer({ available: true, written: false, id: "d0", path: "Fleet.md", kind: "personal", mine: true }));
    show();
    docFetch.mockResolvedValueOnce(Response.json({ ok: true }));
    fireEvent.click(await screen.findByText("Move to Private"));
    await screen.findByText("Move to Knowledge");
    expect(docFetch).toHaveBeenLastCalledWith("/api/v1/docs/d0", expect.objectContaining({ method: "PATCH" }));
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
