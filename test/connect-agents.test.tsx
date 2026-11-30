// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectAgents } from "../src/connect-agents";

// The two things onboarding asks of the shared connect buttons: leave out the
// sign-in/MCP footer, and hand an agent's own app link to the host (the
// desktop app) instead of navigating to it.

afterEach(() => cleanup());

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

  it("leaves out app-link agents where there is no way to open them", () => {
    render(<ConnectAgents mcpUrl="https://markbase.so/mcp" appLinks={false} />);
    expect(screen.queryByText("Cursor")).toBeNull();
    expect(screen.getByText("Claude Code")).toBeTruthy();
  });
});
