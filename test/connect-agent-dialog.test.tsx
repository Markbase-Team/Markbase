// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectOptions, type ConnectOption } from "@markbase/shared/connect-links";

// Connecting one agent, in a dialog: the one thing to do for its kind — a
// command or an address to copy, the agent's page or app to open — and one
// line for what comes after; an app link's by-hand setup behind a link.

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const { ConnectAgentDialog } = await import("../src/connect-agent-dialog");

const local = (id: string): ConnectOption => connectOptions("http://localhost:3006/mcp").find((o) => o.id === id)!;
const hosted = (id: string): ConnectOption => connectOptions("https://markbase.so/mcp").find((o) => o.id === id)!;

let opened: string[];
beforeEach(() => {
  opened = [];
  vi.spyOn(window, "open").mockImplementation((url?: string | URL) => {
    opened.push(String(url));
    return null;
  });
  Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn(async () => {}) }, configurable: true });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const dialog = (id: string) => screen.getByTestId(`agent-dialog-${id}`);

describe("ConnectAgentDialog", () => {
  it("gives a command to copy and what to run after it", async () => {
    render(<ConnectAgentDialog option={local("claude-code")} onClose={() => {}} />);
    expect(screen.getByRole("heading", { name: "Connect Claude Code" })).toBeTruthy();
    expect(dialog("claude-code").textContent).toContain("claude mcp add --transport http markbase-docs http://localhost:3006/mcp");
    expect(dialog("claude-code").textContent).toContain("Then run /mcp in Claude Code to sign in.");
    expect(screen.queryByRole("button", { name: /Open/ })).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy for Claude Code" }));
    });
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("claude mcp add --transport http markbase-docs http://localhost:3006/mcp");
  });

  it("gives an address to copy and opens the agent's page", () => {
    render(<ConnectAgentDialog option={local("chatgpt")} onClose={() => {}} />);
    expect(dialog("chatgpt").textContent).toContain("http://localhost:3006/mcp");
    expect(dialog("chatgpt").textContent).toContain("In ChatGPT Plugins, add a custom MCP server and paste it.");
    fireEvent.click(screen.getByRole("button", { name: "Open ChatGPT" }));
    expect(opened).toEqual(["https://chatgpt.com/plugins"]);
  });

  it("opens Claude's directory for markbase.so", () => {
    render(<ConnectAgentDialog option={hosted("claude")} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Open Claude" }));
    expect(opened).toEqual(["https://claude.ai/directory/markbase"]);
    expect(dialog("claude").textContent).toContain("Choose Connect, then sign in.");
  });

  it("hands an app link to openLink, with the by-hand setup behind a link", () => {
    const openLink = vi.fn();
    render(<ConnectAgentDialog option={local("cursor")} onClose={() => {}} openLink={openLink} />);
    fireEvent.click(screen.getByRole("button", { name: "Open in Cursor" }));
    expect(openLink).toHaveBeenCalledWith(expect.stringMatching(/^cursor:\/\//));
    expect(dialog("cursor").textContent).not.toContain("mcpServers");
    fireEvent.click(screen.getByRole("button", { name: "Set up by hand" }));
    expect(dialog("cursor").textContent).toContain("mcpServers");
  });

  it("follows an app link itself without openLink, and closes on Escape", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const onClose = vi.fn();
    render(<ConnectAgentDialog option={local("vscode")} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Open in VS Code" }));
    // jsdom cannot navigate; it reports the attempt as an error.
    expect(errors.mock.calls.some((c) => String(c[0]).includes("navigation"))).toBe(true);
    fireEvent.keyDown(dialog("vscode"), { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("opens an empty address for an option that has none, rather than failing", () => {
    render(<ConnectAgentDialog option={{ ...local("chatgpt"), href: undefined, copy: undefined }} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Open ChatGPT" }));
    expect(opened).toEqual([""]);
  });
});
