// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The one copy button: the labelled form flips to "Copied" for a moment, the
// icon-only form beside a value is named by its label, and a clipboard that
// refuses says so.

const toastError = vi.fn();
vi.mock("sonner", () => ({ toast: { error: (m: string) => toastError(m) } }));
const { CopyButton } = await import("../src/copy-button");

let writeText: ReturnType<typeof vi.fn>;
beforeEach(() => {
  toastError.mockReset();
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("CopyButton", () => {
  it("copies the text and says Copied for a moment", async () => {
    vi.useFakeTimers();
    render(<CopyButton text="npx markbase" />);
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await act(async () => {});
    expect(writeText).toHaveBeenCalledWith("npx markbase");
    expect(screen.getByRole("button").textContent).toBe("Copied");
    await act(async () => vi.advanceTimersByTime(1500));
    expect(screen.getByRole("button").textContent).toBe("Copy");
  });

  it("sits beside a value as an icon named by its label, with a class of the caller's", async () => {
    render(<CopyButton text="mbw_x" label="Copy the secret" iconOnly className="ml-1" />);
    const button = screen.getByRole("button", { name: "Copy the secret" });
    expect(button.textContent).toBe("");
    expect(button.className).toContain("ml-1");
    fireEvent.click(button);
    await act(async () => {});
    expect(writeText).toHaveBeenCalledWith("mbw_x");
  });

  it("says when the clipboard refuses", async () => {
    writeText.mockRejectedValueOnce(new Error("denied"));
    render(<CopyButton text="x" label="Copy link" iconOnly />);
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    await act(async () => {});
    expect(toastError).toHaveBeenCalledWith("Couldn't copy");
  });
});
