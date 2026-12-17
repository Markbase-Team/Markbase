// @vitest-environment jsdom
import "./ui/setup";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FlagView } from "@markbase/shared/docs";

// Side by side: the other document a flag names, drawn beside this one at the
// passage, with a way to open it and a way to close the view.

const fetchMock = vi.fn();
vi.mock("../src/ui/doc-client", () => ({ useDocFetch: () => fetchMock }));

const { FlagCompare } = await import("../src/ui/flag-compare");

const flag = (over: Partial<FlagView>): FlagView => ({ id: "f1", vault_id: "v1", kind: "outdated", status: "open", how: "", found_at: "2026-12-07T10:00:00", evidence: [], ...over });
const OUTDATED = flag({
  evidence: [
    { doc_id: "d1", title: "Pricing", role: "outdated", quote: "Trials last 7 days." },
    { doc_id: "d4", title: "Trial", role: "cause", quote: "Trials last **14 days**." },
  ],
});
const CONFLICT = flag({
  id: "f2",
  kind: "conflict",
  evidence: [
    { doc_id: "d1", title: "Pricing", role: "side", quote: "Pro is $29." },
    { doc_id: "d2", title: "", role: "side", quote: "Pro is $39." },
  ],
});
const answer = (doc: { title?: string; path?: string | null; content?: string } | null, ok = true) => ({ ok, status: ok ? 200 : 404, json: async () => (doc ? { doc } : {}) });
const settle = () => act(async () => {});

beforeEach(() => {
  fetchMock.mockReset();
  // Where things are on the page: the passage 700px down a pane 400px tall that starts 100px down.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return { top: this.tagName === "MARK" ? 700 : 100 } as DOMRect;
  });
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(400);
});

describe("FlagCompare", () => {
  it("draws the other document, without its front matter, with the passage marked and in view", async () => {
    fetchMock.mockResolvedValue(answer({ title: "Trial", path: "plans/trial.md", content: "---\nstatus: stable\n---\n# Trial\n\nTrials last **14 days**. Ask for more.\n" }));
    const onOpenDoc = vi.fn();
    const onClose = vi.fn();
    render(<FlagCompare flag={OUTDATED} docId="d1" onOpenDoc={onOpenDoc} onClose={onClose} />);
    expect(screen.getByText("Loading Trial…")).not.toBeNull();
    await settle();

    expect(fetchMock).toHaveBeenCalledWith("/api/v1/docs/d4");
    expect(screen.getByText("Outdated · What replaced it")).not.toBeNull();
    expect(screen.getByText("plans/trial.md")).not.toBeNull();
    expect(screen.queryByText(/status: stable/)).toBeNull();
    const mark = document.querySelector("mark.flag-compare-mark");
    expect(mark?.textContent).toBe("Trials last 14 days.");
    // The pane scrolls, by itself, until the passage is in its middle.
    expect(mark?.closest("[data-testid=flag-compare] > div.overflow-y-auto")?.scrollTop).toBe(400);
    expect(screen.queryByText(/not in the document anymore/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Open Trial" }));
    expect(onOpenDoc).toHaveBeenCalledWith("d4", "Trial");
    fireEvent.click(screen.getByRole("button", { name: "Close side by side" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("says so when the passage is no longer in the other document", async () => {
    fetchMock.mockResolvedValue(answer({ content: "Something else." }));
    render(<FlagCompare flag={CONFLICT} docId="d1" onClose={vi.fn()} />);
    await settle();
    expect(screen.getByText("Conflict · Says otherwise")).not.toBeNull();
    expect(screen.getByText("Untitled")).not.toBeNull();
    expect(screen.getByText("This passage is not in the document anymore.")).not.toBeNull();
    expect(screen.queryByRole("button", { name: /^Open/ })).toBeNull();
  });

  it("says so when the other document cannot be loaded, refused or offline", async () => {
    fetchMock.mockResolvedValueOnce(answer(null, false));
    const { unmount } = render(<FlagCompare flag={OUTDATED} docId="d1" onClose={vi.fn()} />);
    await settle();
    expect(screen.getByText("Couldn't load Trial.")).not.toBeNull();
    unmount();

    fetchMock.mockRejectedValueOnce(new Error("offline"));
    render(<FlagCompare flag={OUTDATED} docId="d1" onClose={vi.fn()} />);
    await settle();
    expect(screen.getByText("Couldn't load Trial.")).not.toBeNull();
  });

  it("takes an answer with no document, or a document with nothing in it, as nothing to show", async () => {
    fetchMock.mockResolvedValueOnce(answer(null));
    const { unmount } = render(<FlagCompare flag={OUTDATED} docId="d1" onClose={vi.fn()} />);
    await settle();
    expect(screen.getByText("Couldn't load Trial.")).not.toBeNull();
    unmount();

    fetchMock.mockResolvedValueOnce(answer({}));
    render(<FlagCompare flag={OUTDATED} docId="d1" onClose={vi.fn()} />);
    await settle();
    expect(screen.getByText("Trial")).not.toBeNull();
    expect(screen.getByText("This passage is not in the document anymore.")).not.toBeNull();
  });

  it("drops an answer that comes after it was closed", async () => {
    let answerLate: (v: ReturnType<typeof answer>) => void = () => {};
    fetchMock.mockReturnValue(new Promise((resolve) => (answerLate = resolve)));
    const { unmount } = render(<FlagCompare flag={OUTDATED} docId="d1" onClose={vi.fn()} />);
    unmount();
    await act(async () => answerLate(answer({ title: "Trial", content: "x" })));
    expect(screen.queryByTestId("flag-compare")).toBeNull();
  });

  it("draws nothing for a flag with no other document", () => {
    render(<FlagCompare flag={flag({ kind: "unchecked", evidence: [{ doc_id: "d1", title: "Pricing", role: "subject", quote: null }] })} docId="d1" onClose={vi.fn()} />);
    expect(screen.queryByTestId("flag-compare")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("loads the new document when the flag changes", async () => {
    fetchMock.mockResolvedValueOnce(answer({ title: "Trial", content: "Trials last 14 days." })).mockResolvedValueOnce(answer({ title: "Launch", content: "Pro is $39." }));
    const { rerender } = render(<FlagCompare flag={OUTDATED} docId="d1" onClose={vi.fn()} />);
    await settle();
    rerender(<FlagCompare flag={CONFLICT} docId="d1" onClose={vi.fn()} />);
    await settle();
    expect(fetchMock).toHaveBeenLastCalledWith("/api/v1/docs/d2");
    expect(document.querySelector("mark.flag-compare-mark")?.textContent).toBe("Pro is $39.");
  });
});
