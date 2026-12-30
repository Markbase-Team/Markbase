// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DocDream, DreamRunDetail, DreamRuns } from "@markbase/shared/docs";
import { FIRST_DOC_PATHS } from "@markbase/shared/docs/tour";

// The Dream window follows a run while it is open and tells the shell when it
// ends; the button in a document's header moves it into and out of Private.

const json = vi.fn<(path: string, init?: RequestInit) => Promise<Partial<DreamRunDetail> | DreamRuns>>();
vi.mock("@markbase/shared/api-client", () => ({ api: { json: (path: string, init?: RequestInit) => json(path, init), request: (path: string) => request(path) } }));
/** The document list. */
const request = vi.fn<(path: string) => Promise<Response>>();
const failed = vi.fn();
vi.mock("sonner", () => ({ toast: { error: (m: string) => failed(m) } }));
const docFetch = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>();
vi.mock("../../src/ui/doc-client", () => ({ useDocFetch: () => docFetch }));

const { didLine, DreamDialog, dreamLine } = await import("../../src/ui/dream-dialog");
const { KnowledgeButton } = await import("../../src/ui/knowledge-button");
const { fetchDocList, invalidateDocLists } = await import("../../src/ui/doc-list-fetch");

type Run = Parameters<typeof dreamLine>[0] & object;
const running = (done: number, total: number): Run => ({ id: "r1", status: "running", error: null, ended_at: null, progress: { stage: "dream", done, total } });
const ended = (error: string | null = null, ended_at: string | null = null): Run => ({ id: "r1", status: "completed", error, ended_at });
/** The vault's runs, as the list answers. */
const list = (...runs: Run[]) => ({ available: true, starts: true, credit: null, runs }) as DreamRuns;
const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

describe("the Dream window", () => {
  const onFiles = vi.fn();
  const onClose = vi.fn();
  const open = async () => {
    const view = render(<DreamDialog vault={{ id: "v1", name: "Work" }} onClose={onClose} onFiles={onFiles} />);
    await tick(0);
    return view;
  };
  const button = () => screen.getByRole("button", { name: /^(Start dreaming|Dream again|Dream now|Stop this dream)$/ }) as HTMLButtonElement;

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
    json.mockResolvedValueOnce(list());
    await open();
    // Before anything is read: how much would be, and how to keep a file out.
    expect(request).toHaveBeenCalledWith("/api/v1/docs?vault=v1");
    expect(screen.getByTestId("first-dream").textContent).toMatch(/reads 2 files in Knowledge and never Private \(1 file\)\./);
    fireEvent.click(screen.getByText("Not yet"));
    expect(onClose).toHaveBeenCalledTimes(1);
    await tick(10_000);
    expect(json).toHaveBeenCalledTimes(1);

    json.mockResolvedValueOnce({ id: "r1", status: "running" });
    fireEvent.click(button());
    await tick(0);
    expect(json).toHaveBeenLastCalledWith("/api/v1/vaults/v1/runs", { method: "POST" });
    expect(screen.getByText("Getting ready")).toBeTruthy();
    expect(button().textContent).toBe("Stop this dream");

    json.mockResolvedValueOnce(running(2, 3));
    await tick(3000);
    expect(json).toHaveBeenLastCalledWith("/api/v1/vaults/v1/runs/r1", { cache: "no-store" });
    expect(screen.getByText("Read 2 of 3 changed documents")).toBeTruthy();
    expect(onFiles).not.toHaveBeenCalled();

    json.mockResolvedValueOnce(ended(null, new Date().toISOString())).mockResolvedValueOnce(list(ended(null, new Date().toISOString())));
    await tick(3000);
    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(button().disabled).toBe(false);
    await tick(10_000);
    expect(json).toHaveBeenCalledTimes(5);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("says how far comparing the documents is", () => {
    const at = (stage: "dream" | "lint" | "check", done: number) => dreamLine({ ...running(0, 3), progress: { stage, done, total: 3 } });
    expect(at("check", 1)).toBe("Compared 1 of 3 changed documents");
    expect(at("check", 3)).toBe("Saving what it found");
    expect(at("lint", 1)).toBe("Writing the index");
  });

  it("asks again after a failed ask, and says why a start failed", async () => {
    json.mockRejectedValueOnce(new Error("Offline"));
    request.mockRejectedValue(new Error("Offline"));
    await open();
    expect(screen.getByText("Offline")).toBeTruthy();
    json.mockResolvedValueOnce(list());
    await tick(3000);
    expect(screen.queryByText("Offline")).toBeNull();
    // The list did not come either: the words without the numbers.
    expect(screen.getByTestId("first-dream").textContent).toMatch(/reads everything in Knowledge and never Private\./);
    json.mockRejectedValueOnce(new Error("")).mockResolvedValueOnce(list());
    fireEvent.click(button());
    await tick(0);
    await tick(10_000);
    expect(screen.getByText("Couldn't start the dream.")).toBeTruthy();
    expect(json).toHaveBeenCalledTimes(4);
  });

  it("follows the run someone started in another window", async () => {
    json.mockResolvedValueOnce(list(ended()));
    await open();
    json.mockRejectedValueOnce(new Error("A run of this vault is going.")).mockResolvedValueOnce(list(running(0, 0))).mockResolvedValueOnce(running(1, 3));
    fireEvent.click(button());
    await tick(0);
    expect(screen.getByText("Read 1 of 3 changed documents")).toBeTruthy();
    expect(screen.queryByText("A run of this vault is going.")).toBeNull();
  });

  it("counts the files there are now, not the ones in a list read before", async () => {
    json.mockResolvedValueOnce(list());
    request.mockResolvedValueOnce(Response.json({ docs: [] }));
    await fetchDocList("/api/v1/docs?vault=v1");
    await open();
    expect(screen.getByTestId("first-dream").textContent).toMatch(/reads 2 files in Knowledge/);
  });

  it("does not spend a credit on the documents an account arrives with", async () => {
    json.mockResolvedValue(list());
    request.mockImplementation(async () => Response.json({ docs: [...FIRST_DOC_PATHS, "Private/b.md"].map((path) => ({ path })) }));
    const view = await open();
    expect(screen.getByText(/Write or import something of your own first/)).toBeTruthy();
    expect(button().disabled).toBe(true);
    view.unmount();
    request.mockImplementation(async () => Response.json({ docs: [...FIRST_DOC_PATHS, "Plan.md"].map((path) => ({ path })) }));
    await open();
    expect(button().disabled).toBe(false);
  });

  it("offers no run where only the owner's computer can do one, also while one is going", async () => {
    json.mockResolvedValueOnce({ ...list(running(0, 3)), starts: false }).mockResolvedValue(running(1, 3));
    await open();
    await tick(3000);
    expect(screen.getByText("Read 1 of 3 changed documents")).toBeTruthy();
    expect(screen.getByText(/markdream command/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Dream/ })).toBeNull();
  });

  it("goes on asking however often it fails the same way", async () => {
    json.mockResolvedValueOnce(list(running(0, 3))).mockResolvedValueOnce(running(0, 3)).mockRejectedValue(new Error("Offline"));
    await open();
    for (let i = 0; i < 5; i++) await tick(3000);
    expect(json).toHaveBeenCalledTimes(7);
  });

  it("says when there is no dream here, and drops an answer that comes after it closed", async () => {
    json.mockResolvedValueOnce({ available: false, starts: false, credit: null, monthly: null, automatic: null, runs: [] });
    const first = await open();
    expect(screen.getByText("The dream is not set up here.")).toBeTruthy();
    first.unmount();
    json.mockRejectedValueOnce(new Error(""));
    const second = await open();
    expect(screen.getByText("Couldn't ask how the dream is going.")).toBeTruthy();
    second.unmount();
    for (const late of [() => Promise.resolve(list(ended())), () => Promise.reject(new Error("Offline"))]) {
      json.mockImplementationOnce(() => new Promise((r) => setTimeout(r, 1000)).then(late));
      const closed = await open();
      closed.unmount();
      await tick(10_000);
    }
    expect(json).toHaveBeenCalledTimes(4);
  });

  it("says what is left of the credit, and starts nothing once it is used up or over", async () => {
    const credit = { state: "open", left: 1.624, total: 2, ends_at: "2027-01-04T12:00:00Z" } as const;
    const spent = { ...credit, state: "used", left: 0.3 } as const;
    json.mockResolvedValueOnce({ ...list(), credit }).mockResolvedValueOnce({ id: "r1", status: "running" });
    const view = await open();
    // In the words of the window that asked whether they want one.
    expect(screen.getByRole("dialog").textContent).toMatch(/Write it down\.Forget about it\./);
    expect(screen.getByTestId("dream-offer").textContent).toMatch(/\$1\.62 free credit left until .*No card needed\.$/);
    expect(screen.queryByTestId("dream-credit")).toBeNull();
    fireEvent.click(button());
    await tick(0);
    expect(screen.queryByTestId("dream-credit")).toBeNull();
    // The run took the rest: the window says so without being opened again.
    json.mockResolvedValueOnce(ended()).mockResolvedValueOnce({ ...list(ended()), credit: spent });
    await tick(3000);
    expect(screen.getByTestId("dream-credit").textContent).toMatch(/used up.*The \$0\.30 left is too little for another dream\. You can't add more yet/);
    expect(screen.queryByRole("button", { name: /dream/i })).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Close" }).at(-1)!);
    expect(onClose).toHaveBeenCalled();
    view.unmount();

    json.mockResolvedValueOnce({ ...list(), credit: { ...credit, state: "over" } });
    await open();
    expect(screen.getByTestId("dream-credit").textContent).toMatch(/ended on .*4/);
    expect(screen.queryByTestId("first-dream")).toBeNull();
    expect(screen.queryByRole("button", { name: "Start dreaming" })).toBeNull();
  });

  it("stops a dream that is going, and says why it could not", async () => {
    json.mockResolvedValueOnce({ ...list(running(0, 3)), credit: { state: "open", left: 2, total: 2, ends_at: "2027-01-04T12:00:00Z" } }).mockResolvedValueOnce(running(1, 3));
    await open();
    expect(screen.getByText(/what it has used so far still counts/)).toBeTruthy();
    json.mockRejectedValueOnce(new Error("")).mockResolvedValueOnce(list(running(1, 3))).mockResolvedValueOnce(running(1, 3));
    fireEvent.click(button());
    await tick(0);
    expect(screen.getByText("Couldn't stop the dream.")).toBeTruthy();
    json.mockResolvedValueOnce({ id: "r1", status: "stopped" }).mockResolvedValueOnce(list({ ...ended(), status: "stopped" }));
    fireEvent.click(button());
    await tick(0);
    expect(json).toHaveBeenCalledWith("/api/v1/vaults/v1/runs/r1", { method: "DELETE" });
    expect(screen.getByText("The last run was stopped.")).toBeTruthy();
    expect(onFiles).toHaveBeenCalled();
  });

  it("says nothing of pages when a run wrote none", () => {
    const did = (read: number, found: number) => didLine({ ...ended(), documents_read: read, pages_changed: 0, findings: { new: found, resolved: 0 } } as Run);
    expect([did(3, 1), did(3, 0), did(0, 0)]).toEqual(["Read 3 documents and found 1 passage to check.", "Read 3 documents.", null]);
  });

  it("says what the last dream did, and offers to do it overnight", async () => {
    json.mockResolvedValueOnce({ ...list({ ...ended(), documents_read: 1, pages_changed: 4, findings: { new: 2, resolved: 0 } } as Run), automatic: false });
    await open();
    expect(screen.getByText("Read 1 document, wrote 4 pages and found 2 passages to check.")).toBeTruthy();
    const automatic = () => screen.getByRole("switch", { name: "Keep this vault organized" }).getAttribute("aria-checked");
    expect([automatic(), button().textContent]).toEqual(["false", "Dream again"]);
    json.mockResolvedValueOnce({ automatic: true } as never);
    fireEvent.click(screen.getByRole("switch"));
    await tick(0);
    expect(json).toHaveBeenLastCalledWith("/api/v1/vaults/v1/dream-settings", expect.objectContaining({ method: "PATCH", body: JSON.stringify({ automatic: true, time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone }) }));
    expect([automatic(), button().textContent]).toEqual(["true", "Dream now"]);
    json.mockRejectedValueOnce(new Error(""));
    fireEvent.click(screen.getByRole("switch"));
    await tick(0);
    expect(automatic()).toBe("true");
    expect(screen.getByText("Couldn't change that. Try again.")).toBeTruthy();
  });

  it("goes on dreaming after the first one, unless they turn that off before it", async () => {
    const settings = () => json.mock.calls.filter(([path]) => path.endsWith("/dream-settings")).map(([, init]) => JSON.parse(init!.body as string).automatic);
    const keep = () => screen.getByRole("switch", { name: "Keep this vault organized" });
    json.mockResolvedValueOnce({ ...list(), automatic: false }).mockResolvedValueOnce({ id: "r1", status: "running" }).mockResolvedValueOnce({ automatic: true } as never);
    const view = await open();
    expect(keep().getAttribute("aria-checked")).toBe("true");
    // Nothing is set until they start one.
    expect(settings()).toEqual([]);
    fireEvent.click(button());
    await tick(0);
    expect([settings(), keep().getAttribute("aria-checked")]).toEqual([[true], "true"]);
    view.unmount();

    json.mockReset();
    json.mockResolvedValueOnce({ ...list(), automatic: false }).mockResolvedValueOnce({ id: "r1", status: "running" });
    const second = await open();
    fireEvent.click(keep());
    expect(keep().getAttribute("aria-checked")).toBe("false");
    fireEvent.click(button());
    await tick(0);
    expect([settings(), keep().getAttribute("aria-checked")]).toEqual([[], "false"]);
    second.unmount();

    // One that did not start turns nothing on.
    json.mockReset();
    json.mockResolvedValueOnce({ ...list(), automatic: false }).mockRejectedValueOnce(new Error("No.")).mockResolvedValueOnce({ ...list(), automatic: false });
    const third = await open();
    fireEvent.click(button());
    await tick(0);
    expect([settings(), screen.getByText("No.") !== null]).toEqual([[], true]);
    third.unmount();

    // A later one leaves what they chose.
    json.mockReset();
    json.mockResolvedValueOnce({ ...list(ended()), automatic: false }).mockResolvedValueOnce({ id: "r2", status: "running" });
    await open();
    fireEvent.click(button());
    await tick(0);
    expect(settings()).toEqual([]);
  });

  it("says what a plan has left of the month, and when dreams start again once it is used up", async () => {
    const monthly = { plan: "pro", left: 120, total: 200, renews_at: "2027-01-28T12:00:00Z" } as const;
    json.mockResolvedValueOnce({ ...list(ended()), automatic: true, monthly });
    const view = await open();
    expect(screen.getByTestId("dream-month").textContent).toMatch(/120 of 200 documents left this month.*Starts again on .*28.*counts each time a dream reads it/);
    expect(screen.getByTestId("dream-automatic").textContent).toMatch(/Uses your monthly documents\./);
    expect(screen.getByRole("button", { name: "Dream now" })).toBeTruthy();
    view.unmount();
    json.mockResolvedValueOnce({ ...list(ended()), automatic: true, monthly: { ...monthly, left: 0 } });
    await open();
    expect(screen.getByTestId("dream-month").textContent).toMatch(/used this month.s 200 documents.*Dreams start again on .*28.*all still here/);
    expect(screen.queryByRole("button", { name: "Dream now" })).toBeNull();
    expect(screen.getByTestId("dream-automatic")).toBeTruthy();
  });

  it("says whose credit a team's vault uses", async () => {
    const credit = { state: "open", left: 2, total: 2, ends_at: "2027-01-04T12:00:00Z" } as const;
    const show = async (role: "owner" | "member") => {
      json.mockResolvedValueOnce({ ...list(ended()), automatic: role === "owner" ? false : null, credit: role === "owner" ? credit : null });
      const view = render(<DreamDialog vault={{ id: "v1", name: "Work", kind: "team", role }} onClose={onClose} onFiles={onFiles} />);
      await tick(0);
      return view;
    };
    const mine = await show("owner");
    expect(screen.getByTestId("dream-credit").textContent).toMatch(/they use yours, not your team/);
    expect(screen.getByTestId("dream-automatic").textContent).toMatch(/as the vault.s owner/);
    mine.unmount();
    await show("member");
    expect(screen.getByText(/uses their credit or plan, never yours/)).toBeTruthy();
    expect(screen.queryByTestId("dream-automatic")).toBeNull();
  });

  it("puts each state in a line", () => {
    expect(dreamLine(ended("Two documents could not be read."))).toBe("Two documents could not be read.");
    expect(dreamLine(null)).toBe("Nothing has been read yet.");
    expect(dreamLine(ended())).toMatch(/up to date/);
    expect(dreamLine({ ...ended(), status: "stopped" })).toBe("The last run was stopped.");
    expect(dreamLine({ ...running(0, 0), progress: null })).toBe("Getting ready");
    expect(dreamLine({ ...running(0, 0), waiting: true })).toMatch(/^Waiting in line\./);
    expect(dreamLine(running(3, 3))).toBe("Writing the index");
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

  it("says why someone who may not add to the team's files cannot", async () => {
    docFetch.mockResolvedValueOnce(at("Private/Fleet.md"));
    show();
    await screen.findByText("Move to Knowledge");
    docFetch.mockResolvedValueOnce(Response.json({ error: "Ask its owner for edit access." }, { status: 403 }));
    fireEvent.click(screen.getByText("Move to Knowledge"));
    await vi.waitFor(() => expect(failed).toHaveBeenCalledWith("Ask its owner for edit access."));
    expect(screen.getByText("Move to Knowledge")).toBeTruthy();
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
