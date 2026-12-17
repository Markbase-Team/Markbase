// @vitest-environment jsdom
import "./ui/setup";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { FlagView, Timeline } from "@markbase/shared/docs";
import { DocFlagsPanel } from "../src/ui/doc-flags-panel";

// The Flags panel: each flag with what it stands on and how it was found, the
// worst first; what an editor can do about one; and what is known about the
// document under them.

const NOW = new Date("2026-12-07T12:00:00");
const flag = (over: Partial<FlagView>): FlagView => ({ id: "f1", vault_id: "v1", kind: "conflict", status: "open", how: "Same fact, two values.", found_at: "2026-12-07T10:00:00", evidence: [], ...over });
const CONFLICT = flag({
  evidence: [
    { doc_id: "d1", title: "Pricing", role: "side", quote: "Pro is $29 a month." },
    { doc_id: "d2", title: "Launch plan", role: "side", quote: "Pro launches at $39." },
    { doc_id: "d3", title: "", role: "side", quote: "Pro costs $39." },
  ],
});
const OUTDATED = flag({
  id: "f2",
  kind: "outdated",
  evidence: [
    { doc_id: "d1", title: "Pricing", role: "outdated", quote: "Trials last 7 days." },
    { doc_id: "d4", title: "Trial", role: "cause", quote: "Trials last 14 days." },
  ],
});
const UNCHECKED = flag({ id: "f3", kind: "unchecked", how: "No person has confirmed this.", evidence: [{ doc_id: "d1", title: "Pricing", role: "subject", quote: null }] });
const TL = (over: Partial<Timeline> = {}): Timeline => ({ events: [], last_check: null, changes_since: 0, changed_blocks: [], ...over });
const CHECK = { id: "c1", by: "human:u2", name: "Sam", at: "2026-12-06T09:30:00", version: 1 };

function draw(over: Partial<Parameters<typeof DocFlagsPanel>[0]> = {}) {
  const onDismiss = vi.fn();
  const onConfirm = vi.fn();
  render(<DocFlagsPanel docId="d1" flags={[UNCHECKED, OUTDATED, CONFLICT]} loading={false} editable onDismiss={onDismiss} dismissing={null} error={null} onConfirm={onConfirm} confirming={false} timeline={TL()} now={NOW} {...over} />);
  return { onDismiss, onConfirm };
}

describe("DocFlagsPanel", () => {
  it("says it is loading, or that there is nothing yet", () => {
    draw({ flags: null, loading: true });
    expect(screen.getByText("Loading the flags…")).not.toBeNull();
    draw({ flags: null });
    expect(screen.getByText("No flags yet.")).not.toBeNull();
  });

  it("says so when nothing is flagged", () => {
    draw({ flags: [] });
    expect(screen.getByText(/Nothing flagged\./)).not.toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("lists the flags worst first, each with its quotes and how it was found", () => {
    draw();
    expect(screen.getAllByRole("listitem").map((li) => li.getAttribute("data-testid"))).toEqual(["flag-conflict", "flag-outdated", "flag-unchecked"]);

    const conflict = within(screen.getByTestId("flag-conflict"));
    expect(conflict.getByText("Conflict")).not.toBeNull();
    expect(conflict.getByText("Today 10:00")).not.toBeNull();
    expect(conflict.getByText("This document")).not.toBeNull();
    expect(conflict.getByText("Launch plan")).not.toBeNull();
    expect(conflict.getByText("Untitled")).not.toBeNull();
    expect(conflict.getByText("Pro launches at $39.")).not.toBeNull();
    expect(conflict.getByText("Same fact, two values.")).not.toBeNull();

    const outdated = within(screen.getByTestId("flag-outdated"));
    expect(outdated.getByText("This document says")).not.toBeNull();
    expect(outdated.getByText("Replaced by Trial")).not.toBeNull();

    // An unchecked flag is about the whole document: it quotes nothing.
    const unchecked = within(screen.getByTestId("flag-unchecked"));
    expect(unchecked.queryByText("This document")).toBeNull();
    expect(unchecked.getByText("No person has confirmed this.")).not.toBeNull();
  });

  it("lets an editor confirm an unchecked document and remove any flag", () => {
    const { onDismiss, onConfirm } = draw();
    fireEvent.click(within(screen.getByTestId("flag-unchecked")).getByRole("button", { name: "Mark checked" }));
    expect(onConfirm).toHaveBeenCalled();
    expect(within(screen.getByTestId("flag-conflict")).getByText("Edit the document to fix it.")).not.toBeNull();
    fireEvent.click(within(screen.getByTestId("flag-conflict")).getByRole("button", { name: "Not a problem" }));
    expect(onDismiss).toHaveBeenCalledWith("f1");
  });

  it("shows what is in progress, and what went wrong", () => {
    draw({ dismissing: "f2", confirming: true, error: "Couldn't remove the flag." });
    const busy = within(screen.getByTestId("flag-outdated")).getByRole("button", { name: "Removing" }) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    expect((within(screen.getByTestId("flag-unchecked")).getByRole("button", { name: "Confirming" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Couldn't remove the flag.")).not.toBeNull();
  });

  it("gives a viewer no buttons", () => {
    draw({ editable: false });
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says under the flags who last checked the document and what changed since", () => {
    draw({ timeline: null });
    expect(within(screen.getByTestId("flags-about")).getByText("Nobody yet")).not.toBeNull();
    expect(screen.queryByText("Since")).toBeNull();
  });

  it("names the last check, and counts the changes since", () => {
    draw({ timeline: TL({ last_check: CHECK }) });
    const about = within(screen.getByTestId("flags-about"));
    expect(about.getByText("Sam, Yesterday 09:30")).not.toBeNull();
    expect(about.getByText("Nothing changed")).not.toBeNull();
  });

  it("counts one change and several", () => {
    draw({ timeline: TL({ last_check: CHECK, changes_since: 1 }) });
    expect(screen.getByText("1 change")).not.toBeNull();
    draw({ timeline: TL({ last_check: CHECK, changes_since: 3 }) });
    expect(screen.getByText("3 changes")).not.toBeNull();
  });

  it("opens a quote's document at the passage when the quote is pressed", () => {
    const onOpenQuote = vi.fn();
    const gone = flag({ id: "f9", evidence: [{ doc_id: null, title: "", role: "side", quote: "A deleted document said this." }, CONFLICT.evidence[1]] });
    draw({ flags: [gone], onOpenQuote });
    fireEvent.click(screen.getByRole("button", { name: /Pro launches at \$39\./ }));
    expect(onOpenQuote).toHaveBeenCalledWith(CONFLICT.evidence[1]);
    // A document since deleted has nowhere to go.
    expect(screen.queryByRole("button", { name: /A deleted document/ })).toBeNull();
    expect(screen.getByText("A deleted document said this.")).not.toBeNull();
  });

  it("hands a conflict or an outdated passage to the agent, where there is one", () => {
    const onFix = vi.fn();
    draw({ onFix });
    expect(screen.queryByText("Edit the document to fix it.")).toBeNull();
    fireEvent.click(within(screen.getByTestId("flag-outdated")).getByRole("button", { name: "Fix with agent" }));
    expect(onFix).toHaveBeenCalledWith(OUTDATED);
    // Nothing for the agent to fix in a document nobody has confirmed.
    expect(within(screen.getByTestId("flag-unchecked")).queryByRole("button", { name: "Fix with agent" })).toBeNull();
  });
  it("offers side by side on a flag that names another document, and marks the one shown", () => {
    const onCompare = vi.fn();
    draw({ comparing: "f2", onCompare });
    const buttons = screen.getAllByRole("button", { name: "Side by side" });
    // The conflict and the outdated flag name other documents; the unchecked one does not.
    expect(buttons).toHaveLength(2);
    const outdated = screen.getByTestId("flag-outdated");
    expect(outdated.getAttribute("data-comparing")).toBe("true");
    expect(within(outdated).getByRole("button", { name: "Side by side" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("flag-conflict").getAttribute("data-comparing")).toBeNull();
    fireEvent.click(within(screen.getByTestId("flag-conflict")).getByRole("button", { name: "Side by side" }));
    expect(onCompare).toHaveBeenCalledWith(CONFLICT);
  });

  it("offers no side by side where there is no room for it", () => {
    draw();
    expect(screen.queryByRole("button", { name: "Side by side" })).toBeNull();
  });
});
