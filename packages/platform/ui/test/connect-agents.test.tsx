// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { act } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const success = vi.fn();
const error = vi.fn();
vi.mock("sonner", () => ({ toast: { success: (m: string) => success(m), error: (m: string) => error(m), message: vi.fn() } }));
let phone = false;
vi.mock("../src/use-phone", () => ({ usePhone: () => phone }));
const { ConnectAgents } = await import("../src/connect-agents");

// The two things onboarding asks of the shared connect buttons: leave out the
// sign-in/MCP footer, and hand an agent's own app link to the host (the
// desktop app) instead of navigating to it.

afterEach(() => {
  cleanup();
  phone = false;
});

describe("ConnectAgents", () => {
  it("shows the footer with the MCP address by default, and leaves it out when asked", () => {
    const { rerender } = render(<ConnectAgents mcpUrl="https://markbase.so/mcp" />);
    expect(screen.getByText(/as a remote/)).toBeTruthy();
    expect(screen.getByText("https://markbase.so/mcp")).toBeTruthy();
    rerender(<ConnectAgents mcpUrl="https://markbase.so/mcp" footer={false} />);
    expect(screen.queryByText(/as a remote/)).toBeNull();
  });

  it("hands Cursor's install link to openLink when given one", () => {
    const openLink = vi.fn();
    const onAction = vi.fn();
    render(<ConnectAgents mcpUrl="https://markbase.so/mcp" openLink={openLink} onAction={onAction} />);
    fireEvent.click(screen.getByText("Cursor"));
    expect(onAction).toHaveBeenCalledWith("cursor");
    expect(openLink).toHaveBeenCalledWith(expect.stringMatching(/^cursor:\/\/anysphere\.cursor-deeplink\/mcp\/install\?/));
  });

  it("follows the link itself without openLink", () => {
    // jsdom cannot navigate; it reports the attempt as an error on the window.
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<ConnectAgents mcpUrl="https://markbase.so/mcp" />);
    fireEvent.click(screen.getByText("VS Code"));
    expect(errors.mock.calls.some((c) => String(c[0]).includes("navigation"))).toBe(true);
    errors.mockRestore();
  });

  it("after Codex is picked: a request Codex can run itself, then the first prompt", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn(async () => {}) }, configurable: true });
    render(<ConnectAgents mcpUrl="https://markbase.so/mcp" />);
    expect(screen.queryByText(/send this in/)).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByText("Codex"));
    });
    expect(screen.getByText("No terminal? Send this to Codex instead")).toBeTruthy();
    expect(screen.getByText("Once it's connected, send this in Codex")).toBeTruthy();
  });

  it("leaves ChatGPT out on a phone", () => {
    phone = true;
    render(<ConnectAgents mcpUrl="https://markbase.so/mcp" />);
    expect(screen.queryByText("ChatGPT")).toBeNull();
    expect(screen.getByText("Codex")).toBeTruthy();
  });

  it("leaves out app-link agents where there is no way to open them", () => {
    render(<ConnectAgents mcpUrl="https://markbase.so/mcp" appLinks={false} />);
    expect(screen.queryByText("Cursor")).toBeNull();
    expect(screen.getByText("Claude Code")).toBeTruthy();
  });

  it("copies Claude Code's command, and says it is shown below when the clipboard refuses", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<ConnectAgents mcpUrl="https://markbase.so/mcp" appLinks={false} />);
    await act(async () => {
      fireEvent.click(screen.getAllByText("Claude Code")[0]);
    });
    expect(String(writeText.mock.calls[0][0])).toContain("https://markbase.so/mcp");
    expect(success).toHaveBeenCalled();
    writeText.mockRejectedValueOnce(new Error("denied"));
    await act(async () => {
      fireEvent.click(screen.getAllByText("Claude Code")[0]);
    });
    expect(error).toHaveBeenCalledWith("Couldn't copy it for you. It is shown under the buttons to copy by hand.");
    // The connect buttons say it their own way; the clipboard's own toast stays out of it.
    expect(error).toHaveBeenCalledTimes(1);
  });

  it("opens Claude's directory page without copying anything, on the hosted site", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    render(<ConnectAgents mcpUrl="https://markbase.so/mcp" />);
    await act(async () => {
      fireEvent.click(screen.getAllByText("Claude")[0]);
    });
    expect(writeText).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith(expect.stringContaining("claude"), "_blank", "noopener,noreferrer");
    open.mockRestore();
  });

  it("copies an app link's way by hand, saying once when the clipboard refuses", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    success.mockReset();
    error.mockReset();
    render(<ConnectAgents mcpUrl="https://markbase.so/mcp" openLink={() => {}} />);
    fireEvent.click(screen.getByText("Cursor"));
    const copy = await screen.findByRole("button", { name: /^Copy$/ });
    await act(async () => {
      fireEvent.click(copy);
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(success).toHaveBeenCalledWith("Copied.");
    writeText.mockRejectedValueOnce(new Error("denied"));
    await act(async () => {
      fireEvent.click(copy);
    });
    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith("Couldn't copy it for you. Select it above and copy it by hand.");
  });
});

