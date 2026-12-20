// @vitest-environment jsdom
import "./ui/setup";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { InlineChanges, UnitChange } from "@markbase/shared/docs";
import { ChangesBar } from "../src/ui/changes-bar";
import type { InlineChangesView } from "../src/ui/use-inline-changes";

// The line under the text: how many revisions and by whom, Hide or Show,
// Reject all and Accept all, the track changes switch; a slim line when
// tracking is off with nothing to review, and a banner for a rewrite.

const claude = { name: "Jessie's Claude", agent: true };
const sam = { name: "Sam", agent: false };
const unit = (index: number, authors = [claude]): UnitChange => ({ index, kind: "changed", was: "a", authors, edits: 1, churn: false });

function view(changes: Partial<InlineChanges> | null, over: Partial<InlineChangesView> = {}): InlineChangesView {
  return {
    changes: changes && { mode: "inline", since: 1, from: { kind: "review" }, latest: 4, created: null, units: [unit(1)], removed: [], total: 8, ...changes },
    marks: null,
    shown: true,
    setShown: vi.fn(),
    showRewrite: false,
    setShowRewrite: vi.fn(),
    tracking: true,
    busy: false,
    error: null,
    review: vi.fn(async () => {}),
    setTracking: vi.fn(async () => {}),
    ...over,
  };
}
const bar = () => screen.queryByTestId("changes-bar");
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

describe("ChangesBar", () => {
  it("shows nothing before an answer, or with nothing to review while tracking is on or unknown", () => {
    render(<ChangesBar view={view(null)} />);
    expect(bar()).toBeNull();
    render(<ChangesBar view={view({ mode: "none", units: [] })} />);
    expect(bar()).toBeNull();
    render(<ChangesBar view={view({ mode: "none", units: [] }, { tracking: null })} />);
    expect(bar()).toBeNull();
  });

  it("says when track changes is off, and turns it on", () => {
    const v = view({ mode: "none", units: [] }, { tracking: false });
    render(<ChangesBar view={v} />);
    expect(bar()!.textContent).toContain("Track changes is off. Edits are not marked.");
    expect(screen.queryByRole("button", { name: /Accept all/ })).toBeNull();
    fireEvent.click(button("Track changes off"));
    expect(v.setTracking).toHaveBeenCalledWith(true);
  });

  it("counts the revisions by author, hides them, and accepts or rejects them all", () => {
    const v = view({ units: [unit(1), unit(2, [sam])], removed: [{ before: 3, texts: ["x", "y"], authors: [sam], at: "" }] });
    render(<ChangesBar view={v} />);
    // One revision per changed unit and per run of removed lines: each is accepted on its own.
    expect(bar()!.textContent).toContain("3 revisions");
    // The 2-line removal is one revision: Sam 2 and Claude 1 make the 3.
    expect(bar()!.textContent).toContain("Sam 2");
    expect(bar()!.textContent).toContain("Jessie's Claude 1");
    fireEvent.click(button("Hide"));
    expect(v.setShown).toHaveBeenCalledWith(false);
    fireEvent.click(button("Reject all"));
    expect(v.review).toHaveBeenCalledWith("reject", "all");
    fireEvent.click(button("Accept all"));
    expect(v.review).toHaveBeenCalledWith("accept", "all");
    fireEvent.click(button("Track changes on"));
    expect(v.setTracking).toHaveBeenCalledWith(false);
  });

  it("words one revision in the singular, holds the buttons while busy, and says what went wrong", () => {
    render(<ChangesBar view={view({}, { busy: true, error: "Couldn't accept it." })} />);
    expect(bar()!.textContent).toContain("1 revision");
    expect(bar()!.textContent).not.toContain("1 revisions");
    expect(bar()!.textContent).toContain("Couldn't accept it.");
    expect(button("Accept all").disabled).toBe(true);
    expect(button("Reject all").disabled).toBe(true);
    expect(button("Track changes on").disabled).toBe(true);
    expect(button("Hide").disabled).toBe(false);
  });

  it("offers no Accept, Reject or switch to someone the answer gives no review", () => {
    render(<ChangesBar view={view({}, { tracking: null })} />);
    expect(bar()).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Accept all" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject all" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Tracking/ })).toBeNull();
  });

  it("says how many are hidden, and shows them again", () => {
    const v = view({ units: [unit(1), unit(2)] }, { shown: false });
    const { rerender } = render(<ChangesBar view={v} />);
    expect(bar()!.textContent).toContain("2 revisions hidden");
    expect(screen.queryByRole("button", { name: "Accept all" })).toBeNull();
    fireEvent.click(button("Show"));
    expect(v.setShown).toHaveBeenCalledWith(true);
    rerender(<ChangesBar view={view({}, { shown: false })} />);
    expect(bar()!.textContent).toContain("1 revision hidden");
  });

  it("is a banner for a rewrite, with its marks one click away", () => {
    const v = view({ mode: "rewrite", units: [unit(0), unit(1), unit(2, [sam])] });
    const { rerender } = render(<ChangesBar view={v} />);
    expect(bar()!.dataset.mode).toBe("rewrite");
    expect(bar()!.textContent).toContain("Rewritten by Jessie's Claude, Sam");
    expect(bar()!.textContent).toContain("3 of 8 blocks");
    expect(screen.queryByRole("button", { name: "Hide" })).toBeNull();
    fireEvent.click(button("Show marks"));
    expect(v.setShowRewrite).toHaveBeenCalledWith(true);
    const shown = view({ mode: "rewrite" }, { showRewrite: true });
    rerender(<ChangesBar view={shown} />);
    fireEvent.click(button("Hide marks"));
    expect(shown.setShowRewrite).toHaveBeenCalledWith(false);
    expect(button("Accept all")).not.toBeNull();
  });
});
