// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { act } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
let phone = false;
vi.mock("../src/use-phone", () => ({ usePhone: () => phone }));
const { ConnectAgents } = await import("../src/connect-agents");

// The agent list onboarding shows: pressing an agent shows its steps
// (ConnectAgentSteps) under the list; the footer can be left out, and an
// agent's own app link goes to the host (the desktop app).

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

  it("picking an agent shows its steps under the list, the same as the Connections tab's dialog", async () => {
    const openLink = vi.fn();
    const onAction = vi.fn();
    render(<ConnectAgents mcpUrl="https://markbase.so/mcp" openLink={openLink} onAction={onAction} />);
    expect(screen.queryByTestId("connect-steps-cursor")).toBeNull();
    fireEvent.click(screen.getByText("Cursor"));
    expect(onAction).toHaveBeenCalledWith("cursor");
    expect(openLink).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /Cursor/, pressed: true })).toBeTruthy();
    fireEvent.click(within(screen.getByTestId("connect-steps-cursor")).getByRole("button", { name: "Open in Cursor" }));
    expect(openLink).toHaveBeenCalledWith(expect.stringMatching(/^cursor:\/\/anysphere\.cursor-deeplink\/mcp\/install\?/));
    fireEvent.click(screen.getByText("Codex"));
    expect(screen.queryByTestId("connect-steps-cursor")).toBeNull();
    expect(screen.getByTestId("connect-steps-codex").textContent).toContain("codex mcp add markbase-docs --url https://markbase.so/mcp");
  });

  it("on markbase.so, pressing Claude or Claude Code opens the listing at once; Claude Code keeps its command", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    render(<ConnectAgents mcpUrl="https://markbase.so/mcp" />);
    for (const name of ["Claude", "Claude Code"]) {
      open.mockClear();
      fireEvent.click(screen.getByText(name));
      expect(open.mock.calls).toEqual([["https://claude.ai/plugins/id/plugin_01FsFmEim5BcogisbMdc24DK?via=directory", "_blank", "noopener,noreferrer"]]);
    }
    const steps = screen.getByTestId("connect-steps-claude-code");
    expect(steps.textContent).not.toContain("claude mcp add");
    fireEvent.click(within(steps).getByRole("button", { name: "Use the terminal instead" }));
    expect(steps.textContent).toContain("claude mcp add --transport http markbase-docs https://markbase.so/mcp");
    open.mockRestore();
  });

  it("on an instance of one's own, pressing them opens nothing: the listing does not reach it", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    render(<ConnectAgents mcpUrl="https://docs.example.com/mcp" />);
    fireEvent.click(screen.getByText("Claude"));
    fireEvent.click(screen.getByText("Claude Code"));
    expect(open).not.toHaveBeenCalled();
    expect(screen.getByTestId("connect-steps-claude-code").textContent).toContain("claude mcp add --transport http markbase-docs https://docs.example.com/mcp");
    open.mockRestore();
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

});

