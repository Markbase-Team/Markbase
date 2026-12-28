// @vitest-environment jsdom
import "./ui/setup";
import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RETRY_MS, TRIES, TRIES_ON_SCREEN, quoteProbe, requestQuoteJump, useQuoteJump } from "../src/ui/quote-jump";

// A quote pressed in the Flags panel: the view that holds its document
// scrolls to it, trying again while the document loads, and no other view
// touches it.

function View({ holds, jump, onMissing }: { holds: (id: string) => boolean; jump: (id: string, quote: string) => boolean | null; onMissing?: () => void }) {
  useQuoteJump(holds, jump, onMissing);
  return null;
}
const holdsD1 = (id: string) => id === "d1";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("useQuoteJump", () => {
  it("jumps in the view that holds the document, once", () => {
    const jump = vi.fn(() => true);
    const other = vi.fn(() => true);
    render(<View holds={holdsD1} jump={jump} />);
    render(<View holds={(id) => id === "d2"} jump={other} />);
    vi.runAllTimers();
    expect(jump).not.toHaveBeenCalled();

    requestQuoteJump({ docId: "d1", quote: "Pro is $29." });
    vi.runAllTimers();
    expect(jump).toHaveBeenCalledTimes(1);
    expect(jump).toHaveBeenCalledWith("d1", "Pro is $29.");
    expect(other).not.toHaveBeenCalled();
  });

  it("serves a jump asked before the document's view was there", () => {
    requestQuoteJump({ docId: "d1", quote: "q" });
    const jump = vi.fn(() => true);
    render(<View holds={holdsD1} jump={jump} />);
    vi.runAllTimers();
    expect(jump).toHaveBeenCalledWith("d1", "q");
  });

  it("tries again while the passage is not there yet, and says so when it is gone", () => {
    let found: boolean | null = false;
    const jump = vi.fn(() => found);
    const missing = vi.fn();
    render(<View holds={holdsD1} jump={jump} onMissing={missing} />);
    requestQuoteJump({ docId: "d1", quote: "q" });
    vi.advanceTimersByTime(RETRY_MS * 2);
    expect(jump).toHaveBeenCalledTimes(3);
    found = true;
    vi.advanceTimersByTime(RETRY_MS);
    expect(jump).toHaveBeenCalledTimes(4);
    vi.runAllTimers();
    expect(jump).toHaveBeenCalledTimes(4);

    found = false;
    requestQuoteJump({ docId: "d1", quote: "gone" });
    vi.runAllTimers();
    expect(jump).toHaveBeenCalledTimes(4 + TRIES_ON_SCREEN);
    expect(missing).toHaveBeenCalledTimes(1);

    // Never on screen: it is not known what the document says.
    jump.mockClear();
    found = null;
    requestQuoteJump({ docId: "d1", quote: "unseen" });
    vi.runAllTimers();
    expect(jump).toHaveBeenCalledTimes(TRIES);
    expect(missing).toHaveBeenCalledTimes(1);
  });

  it("starts over for a newer request, and stops when the view goes", () => {
    const jump = vi.fn(() => false);
    const { unmount } = render(<View holds={holdsD1} jump={jump} />);
    requestQuoteJump({ docId: "d1", quote: "first" });
    vi.advanceTimersByTime(RETRY_MS);
    requestQuoteJump({ docId: "d1", quote: "second" });
    vi.advanceTimersByTime(0);
    expect(jump).toHaveBeenLastCalledWith("d1", "second");
    const calls = jump.mock.calls.length;
    unmount();
    vi.runAllTimers();
    expect(jump).toHaveBeenCalledTimes(calls);
  });
});

describe("quoteProbe", () => {
  it("takes the markdown off a quote, and keeps a link's words", () => {
    expect(quoteProbe("Secrets are **committed** to `central-hub/secrets/`, see [the layout](#layout)")).toBe("Secrets are committed to central-hub/secrets/, see the layout");
    expect(quoteProbe("# central-hub/secrets/")).toBe("central-hub/secrets/");
    expect(quoteProbe("- **`cloudflare.env`** tokens")).toBe("cloudflare.env tokens");
  });

  it("looks for the longest piece of a table row or a wrapped line, and for nothing in bare marks", () => {
    expect(quoteProbe("| `404` | Resource not found. |")).toBe("Resource not found.");
    expect(quoteProbe("Shared URLs are always\nthe canonical one")).toBe("Shared URLs are always");
    expect(quoteProbe("**")).toBe("");
  });
});
