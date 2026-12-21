// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectOptions, type ConnectOption } from "@markbase/shared/connect-links";

// One agent's steps, shared by onboarding and the Connections tab: Open copies
// the address on the way (saying so), quietly when the clipboard refuses, since
// the address is shown to copy by hand; an agent without steps gets its one line.

const toasts = { success: vi.fn(), error: vi.fn() };
vi.mock("sonner", () => ({ toast: toasts }));
const { ConnectAgentSteps } = await import("../src/connect-agent-steps");

const local = (id: string): ConnectOption => connectOptions("http://localhost:3006/mcp").find((o) => o.id === id)!;
let writeText = vi.fn(async (_t: string) => {});
beforeEach(() => {
  writeText = vi.fn(async (_t: string) => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  vi.spyOn(window, "open").mockReturnValue(null);
  toasts.success.mockClear();
  toasts.error.mockClear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ConnectAgentSteps", () => {
  it("copies the address on the way to Claude, and says what to do there", async () => {
    const claude = local("claude");
    render(<ConnectAgentSteps option={claude} />);
    expect(screen.getByText(claude.next)).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Open Claude" }));
    });
    expect(writeText).toHaveBeenCalledWith("http://localhost:3006/mcp");
    expect(toasts.success).toHaveBeenCalledWith(claude.after);
  });

  it("stays quiet when the clipboard refuses: the address is on screen to copy", async () => {
    writeText.mockRejectedValueOnce(new Error("denied"));
    render(<ConnectAgentSteps option={local("claude")} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Open Claude" }));
    });
    expect(toasts.error).not.toHaveBeenCalled();
    expect(window.open).toHaveBeenCalledWith(expect.stringContaining("claude.ai"), "_blank", "noopener,noreferrer");
  });
});
