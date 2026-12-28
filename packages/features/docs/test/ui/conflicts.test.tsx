// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import { docExtensions, markdownToDoc, type ConflictChoice, type DocConflict, type DocConflicts as DocConflictsAnswer, type DocOutOfDate } from "@markbase/shared/docs";

// The passages another document contradicts: marked in the text, never
// written into it, with a chip that opens to both sides and a choice.

const docFetch = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>();
vi.mock("../../src/ui/doc-client", () => ({ useDocFetch: () => docFetch }));
const ask = vi.fn(async () => {});
let answer: DocConflictsAnswer | null = null;
const useDocAnswer = vi.fn((_id: string, _what: string, _enabled: boolean) => ({ answer, ask }));
vi.mock("../../src/ui/use-doc-answer", () => ({ useDocAnswer: (id: string, what: string, enabled: boolean) => useDocAnswer(id, what, enabled) }));
const toast = { success: vi.fn(), error: vi.fn() };
vi.mock("sonner", () => ({ toast }));

const { DocConflicts, setConflictMarks } = await import("../../src/ui/doc-conflicts");
const { OutOfDateBanner } = await import("../../src/ui/out-of-date-banner");
const { useConflicts } = await import("../../src/ui/use-conflicts");

const conflict = (over: Partial<DocConflict> = {}): DocConflict => ({
  id: "f1",
  quote: "The plan is **20%** off.",
  reason: "15 or 20.",
  other: { id: "d2", title: "Launch plan", quote: "The plan is 15% off." },
  newer: null,
  choices: ["this", "other", "both"],
  ...over,
});

describe("the marks", () => {
  const choose = vi.fn<(c: DocConflict, keep: ConflictChoice) => Promise<void>>(async () => {});
  const open = vi.fn();
  let ed: Editor;
  const mark = (conflicts: DocConflict[]) => act(async () => setConflictMarks(ed, conflicts, { choose, open }));
  const marked = () => [...ed.view.dom.querySelectorAll(".doc-conflict")].map((n) => n.textContent).join("");
  const chips = () => [...ed.view.dom.querySelectorAll<HTMLElement>(".doc-conflict-chip")];

  beforeEach(() => {
    choose.mockClear();
    open.mockClear();
    const el = document.createElement("div");
    document.body.appendChild(el);
    ed = new Editor({ element: el, extensions: [...docExtensions, DocConflicts], content: markdownToDoc("# Pricing\n\nThe plan is **20%** off.\n\nMore.").toJSON() });
  });
  afterEach(async () => {
    await act(async () => {
      ed.destroy();
      await new Promise((r) => setTimeout(r));
    });
    document.body.innerHTML = "";
  });

  it("marks the passage, follows it as the text moves, and goes when its words do", async () => {
    await mark([conflict()]);
    expect(marked()).toBe("The plan is 20% off.");
    expect(chips().map((c) => c.textContent)).toEqual(["Conflicts with Launch plan"]);
    const before = chips()[0];
    await act(async () => void ed.commands.insertContentAt(0, "<p>First.</p>"));
    expect(marked()).toBe("The plan is 20% off.");
    expect(chips()[0]).toBe(before);
    expect(ed.getText()).not.toContain("Conflicts");
    await act(async () => void ed.commands.setContent(markdownToDoc("Nothing.").toJSON()));
    expect(marked()).toBe("");
    expect(chips()).toEqual([]);
    // Selecting changes nothing, and clearing them clears them.
    await act(async () => void ed.commands.selectAll());
    await mark([]);
    expect(chips()).toEqual([]);
  });

  it("opens to both sides, and keeps the one the person picks", async () => {
    await mark([conflict({ newer: "other" })]);
    fireEvent.click(chips()[0]);
    const panel = await screen.findByTestId("conflict");
    expect(panel.textContent).toContain("Which one is right?");
    expect(panel.textContent).toContain("The plan is 20% off.");
    expect(panel.textContent).toContain("The plan is 15% off.");
    expect(screen.getAllByText("Newer")).toHaveLength(1);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Keep what Launch plan says" })));
    expect(choose).toHaveBeenLastCalledWith(expect.objectContaining({ id: "f1" }), "other");
    await waitFor(() => expect(screen.queryByTestId("conflict")).toBeNull());
    fireEvent.click(chips()[0]);
    await act(async () => void fireEvent.click(await screen.findByRole("button", { name: "Keep what This document says" })));
    expect(choose).toHaveBeenLastCalledWith(expect.objectContaining({ id: "f1" }), "this");
    fireEvent.click(chips()[0]);
    await act(async () => void fireEvent.click(await screen.findByRole("button", { name: "Both are right" })));
    expect(choose).toHaveBeenLastCalledWith(expect.objectContaining({ id: "f1" }), "both");
  });

  it("opens the other document, and offers no choice that is not theirs", async () => {
    await mark([conflict({ choices: ["both"], newer: "this" })]);
    fireEvent.click(chips()[0]);
    const panel = await screen.findByTestId("conflict");
    expect(panel.textContent).toContain("Edit the one that is wrong.");
    expect(screen.queryByText("Keep this")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Launch plan" }));
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ id: "f1" }));
    await waitFor(() => expect(screen.queryByTestId("conflict")).toBeNull());
    await mark([conflict({ choices: [] })]);
    fireEvent.click(chips()[0]);
    expect((await screen.findByTestId("conflict")).textContent).not.toContain("Both are right");
  });
});

const mark: DocOutOfDate = { id: "w1", reason: "Hosting moved.", other: { id: "d2", title: "Hosting" }, may_keep: true };

describe("the banner of a document that is out of date", () => {
  it("says why, opens the one that replaced it, and lets who may say that it still holds", async () => {
    const [open, holds] = [vi.fn(), vi.fn(async () => {})];
    const { rerender } = render(<OutOfDateBanner mark={mark} onOpen={open} onStillHolds={holds} />);
    expect(screen.getByRole("note").textContent).toContain("Hosting moved.");
    fireEvent.click(screen.getByRole("button", { name: "Open Hosting" }));
    expect(open).toHaveBeenCalledWith("d2");
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "It still holds" })));
    expect(holds).toHaveBeenCalledTimes(1);
    rerender(<OutOfDateBanner mark={{ ...mark, may_keep: false }} onOpen={open} onStillHolds={holds} />);
    expect(screen.queryByRole("button", { name: "It still holds" })).toBeNull();
  });
});

describe("useConflicts", () => {
  beforeEach(() => {
    answer = null;
    docFetch.mockReset();
    ask.mockClear();
    toast.success.mockClear();
    toast.error.mockClear();
  });

  it("asks for the document's conflicts, and has none before the answer", () => {
    const { result, rerender } = renderHook(() => useConflicts("d1", true));
    expect(useDocAnswer).toHaveBeenLastCalledWith("d1", "conflicts", true);
    expect(result.current.conflicts).toEqual([]);
    answer = { conflicts: [conflict()], out_of_date: null };
    rerender();
    expect(result.current.conflicts).toEqual([conflict()]);
  });

  it("takes off the mark that all of it is out of date", async () => {
    const { result, rerender } = renderHook(() => useConflicts("d1", true));
    expect(result.current.outOfDate).toBeNull();
    await act(() => result.current.stillHolds());
    expect(docFetch).not.toHaveBeenCalled();
    answer = { conflicts: [], out_of_date: mark };
    rerender();
    expect(result.current.outOfDate).toEqual(mark);
    docFetch.mockResolvedValue(Response.json({ ok: true }));
    await act(() => result.current.stillHolds());
    expect(docFetch).toHaveBeenCalledWith("/api/v1/docs/d1/conflicts", expect.objectContaining({ body: JSON.stringify({ id: "w1", keep: "both" }) }));
    expect(toast.success).toHaveBeenCalledWith("Mark taken off");
  });

  it("sends the choice, says what else changed, and asks again whatever came of it", async () => {
    const { result } = renderHook(() => useConflicts("d1", true));
    const choose = (keep: ConflictChoice) => act(() => result.current.choose(conflict(), keep));
    docFetch.mockResolvedValue(Response.json({ ok: true }));
    await choose("this");
    expect(docFetch).toHaveBeenCalledWith("/api/v1/docs/d1/conflicts", expect.objectContaining({ method: "POST", body: JSON.stringify({ id: "f1", keep: "this" }) }));
    expect(toast.success).toHaveBeenCalledWith("Updated Launch plan");
    await choose("other");
    expect(toast.success).toHaveBeenCalledTimes(1);
    docFetch.mockResolvedValue(Response.json({ error: "The text changed while you looked." }, { status: 409 }));
    await choose("this");
    expect(toast.error).toHaveBeenLastCalledWith("The text changed while you looked.");
    docFetch.mockResolvedValue(new Response("<html>", { status: 502 }));
    await choose("this");
    expect(toast.error).toHaveBeenLastCalledWith("Couldn't save your choice.");
    docFetch.mockRejectedValue(new Error("offline"));
    await choose("this");
    expect(toast.error).toHaveBeenLastCalledWith("Couldn't reach Markbase. Try again.");
    expect(ask).toHaveBeenCalledTimes(5);
  });
});
