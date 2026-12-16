// @vitest-environment jsdom
import "./ui/setup";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { InlineChanges, UnitChange } from "@markbase/shared/docs";
import { ChangesBar, sinceText } from "../src/ui/changes-bar";
import type { InlineChangesView } from "../src/ui/use-inline-changes";

// The line above the text: how many changes and by whom, since when, Mark all
// seen; a banner for a document new to the reader or mostly rewritten.

const claude = { name: "Jessie's Claude", agent: true };
const sam = { name: "Sam", agent: false };
const unit = (index: number, authors = [claude]): UnitChange => ({ index, kind: "changed", was: "a", authors, edits: 1, churn: false });

function view(changes: Partial<InlineChanges> | null, over: Partial<InlineChangesView> = {}): InlineChangesView {
  return {
    changes: changes && { mode: "inline", since: 1, from: null, latest: 4, created: { actor: claude, at: new Date().toISOString() }, units: [unit(1)], removed: [], total: 8, ...changes },
    marks: null,
    baseline: "visit",
    setBaseline: vi.fn(),
    showRewrite: false,
    setShowRewrite: vi.fn(),
    markSeen: vi.fn(),
    ...over,
  };
}
const bar = () => screen.queryByTestId("changes-bar");

describe("sinceText", () => {
  it("says what the baseline is", () => {
    expect(sinceText(null)).toBe("");
    expect(sinceText({ kind: "visit" })).toBe("since your last visit");
    expect(sinceText({ kind: "check", name: "Sam" })).toBe("since Sam checked it");
    expect(sinceText({ kind: "person", name: "Jessie" })).toBe("since Jessie's last edit");
    expect(sinceText({ kind: "mine" })).toBe("since your last edit");
  });
});

describe("ChangesBar", () => {
  it("shows nothing without changes", () => {
    render(<ChangesBar view={view(null)} checkName={null} />);
    expect(bar()).toBeNull();
    render(<ChangesBar view={view({ mode: "none" })} checkName={null} />);
    expect(bar()).toBeNull();
  });

  it("counts the changes by author, and marks them seen", () => {
    const v = view({ units: [unit(1), unit(2, [sam])], removed: [{ before: 3, texts: ["x", "y"], authors: [sam], at: "" }] });
    render(<ChangesBar view={v} checkName="Leo" />);
    expect(bar()!.textContent).toContain("4 changes");
    expect(bar()!.textContent).toContain("Sam 3");
    expect(bar()!.textContent).toContain("Jessie's Claude 1");
    expect(bar()!.textContent).not.toContain("since");
    fireEvent.click(screen.getByRole("button", { name: "Mark all seen" }));
    expect(v.markSeen).toHaveBeenCalled();
  });

  it("chooses the baseline, Since last check only when there was one", () => {
    const v = view({ units: [unit(1)], from: { kind: "person", name: "Jessie" } });
    const { rerender } = render(<ChangesBar view={v} checkName={null} />);
    expect(bar()!.textContent).toContain("1 change");
    expect(bar()!.textContent).toContain("since Jessie's last edit");
    const picker = screen.getByRole("combobox", { name: "Show changes since" }) as HTMLSelectElement;
    expect((screen.getByRole("option", { name: "Since last check" }) as HTMLOptionElement).disabled).toBe(true);
    fireEvent.change(picker, { target: { value: "off" } });
    expect(v.setBaseline).toHaveBeenCalledWith("off");
    rerender(<ChangesBar view={v} checkName="Leo" />);
    expect((screen.getByRole("option", { name: "Since Leo checked it" }) as HTMLOptionElement).disabled).toBe(false);
  });

  it("ignores a value that is not a baseline", () => {
    const v = view({});
    render(<ChangesBar view={v} checkName={null} />);
    const picker = screen.getByRole("combobox", { name: "Show changes since" });
    const option = document.createElement("option");
    option.value = "bogus";
    picker.appendChild(option);
    fireEvent.change(picker, { target: { value: "bogus" } });
    expect(v.setBaseline).not.toHaveBeenCalled();
  });

  it("says how many are hidden when changes are off, and shows them again", () => {
    const v = view({ units: [unit(1), unit(2)] }, { baseline: "off" });
    const { rerender } = render(<ChangesBar view={v} checkName={null} />);
    expect(bar()!.textContent).toContain("2 changes hidden");
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(v.setBaseline).toHaveBeenCalledWith("visit");
    rerender(<ChangesBar view={view({}, { baseline: "off" })} checkName={null} />);
    expect(bar()!.textContent).toContain("1 change hidden");
  });

  it("is a banner for a document new to the reader", () => {
    const v = view({ mode: "new", since: null, units: [] });
    const { rerender } = render(<ChangesBar view={v} checkName={null} />);
    expect(bar()!.dataset.mode).toBe("new");
    expect(bar()!.textContent).toContain("New");
    expect(bar()!.textContent).toContain("Created by Jessie's Claude just now");
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mark as read" }));
    expect(v.markSeen).toHaveBeenCalled();
    rerender(<ChangesBar view={view({ mode: "new", since: null, created: null })} checkName={null} />);
    expect(bar()!.textContent).not.toContain("Created by");
  });

  it("is a banner for a rewrite, with its marks one click away", () => {
    const v = view({ mode: "rewrite", units: [unit(0), unit(1), unit(2, [sam])] });
    const { rerender } = render(<ChangesBar view={v} checkName={null} />);
    expect(bar()!.textContent).toContain("Rewritten by Jessie's Claude, Sam");
    expect(bar()!.textContent).toContain("3 of 8 blocks");
    fireEvent.click(screen.getByRole("button", { name: "Show changes" }));
    expect(v.setShowRewrite).toHaveBeenCalledWith(true);
    const shown = view({ mode: "rewrite" }, { showRewrite: true });
    rerender(<ChangesBar view={shown} checkName={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Hide changes" }));
    expect(shown.setShowRewrite).toHaveBeenCalledWith(false);
  });
});
