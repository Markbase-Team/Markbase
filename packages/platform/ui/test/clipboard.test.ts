// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

// The one call to the clipboard: true when the text got there, a toast when
// it didn't (unless the caller says it its own way), and a toast for a copy
// nobody can see happen when the caller asks for one.

const success = vi.fn();
const error = vi.fn();
vi.mock("sonner", () => ({ toast: { success: (m: string) => success(m), error: (m: string) => error(m) } }));
const { copyText } = await import("../src/clipboard");

let writeText: ReturnType<typeof vi.fn>;
beforeEach(() => {
  success.mockReset();
  error.mockReset();
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});

describe("copyText", () => {
  it("puts the text on the clipboard, quietly unless asked to say so", async () => {
    expect(await copyText("a")).toBe(true);
    expect(writeText).toHaveBeenCalledWith("a");
    expect(success).not.toHaveBeenCalled();
    expect(await copyText("b", { copied: "Copied" })).toBe(true);
    expect(success).toHaveBeenCalledWith("Copied");
  });

  it("says when the clipboard refuses, in its own words or the caller's, or not at all", async () => {
    writeText.mockRejectedValue(new Error("denied"));
    expect(await copyText("a")).toBe(false);
    expect(error).toHaveBeenLastCalledWith("Couldn't copy");
    expect(await copyText("a", { failed: "No clipboard here" })).toBe(false);
    expect(error).toHaveBeenLastCalledWith("No clipboard here");
    error.mockReset();
    expect(await copyText("a", { failed: null, copied: "Copied" })).toBe(false);
    expect(error).not.toHaveBeenCalled();
    expect(success).not.toHaveBeenCalled();
  });

  it("is a refusal, not a crash, on a page that has no clipboard", async () => {
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    expect(await copyText("a")).toBe(false);
    expect(error).toHaveBeenCalledWith("Couldn't copy");
  });
});
