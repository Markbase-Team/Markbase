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
  it("Codex: the command, a request Codex can run itself, and the first prompt", async () => {
    render(<ConnectAgentDialog option={local("codex")} onClose={() => {}} />);
    const text = dialog("codex").textContent ?? "";
    expect(text).toContain("codex mcp add markbase-docs --url http://localhost:3006/mcp");
    expect(text).toContain("Run it in your terminal and approve the sign-in. Codex then starts on your PRD.");
    expect(text).toContain(`&& codex "Write a PRD`);
    expect(text).toContain("No terminal? Send this to Codex instead");
    expect(text).toContain("Once it's connected, send this in Codex");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy the request for Codex" }));
    });
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringMatching(/^Add Markbase: run codex mcp add/));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy the prompt" }));
    });
    expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith(expect.stringMatching(/PRD/));
  });

  it("opens ChatGPT on a new chat with the prompt typed, in a new tab", () => {
    render(<ConnectAgentDialog option={local("chatgpt")} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Open in ChatGPT with this prompt" }));
    expect(opened.at(-1)).toMatch(/^https:\/\/chatgpt\.com\/\?prompt=Write%20a%20PRD/);
  });

  it("hands the Codex app's prompt link to openLink when given one", () => {
    const openLink = vi.fn();
    render(<ConnectAgentDialog option={local("codex")} onClose={() => {}} openLink={openLink} />);
    fireEvent.click(screen.getByRole("button", { name: "Open in Codex with this prompt" }));
    expect(openLink).toHaveBeenCalledWith(expect.stringMatching(/^codex:\/\/new\?prompt=Write%20a%20PRD/));
  });

  it("follows the Codex app's prompt link itself without openLink", () => {
    // jsdom cannot navigate; it reports the attempt as an error on the window.
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<ConnectAgentDialog option={local("codex")} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Open in Codex with this prompt" }));
    expect(errors.mock.calls.some((c) => String(c[0]).includes("navigation"))).toBe(true);
  });

  it("no prompt button for an agent that takes no prompt in a link", () => {
    render(<ConnectAgentDialog option={local("claude-code")} onClose={() => {}} />);
    expect(screen.queryByRole("button", { name: /with this prompt/ })).toBeNull();
  });

  it("an agent without a request of its own still gets the first prompt", () => {
    render(<ConnectAgentDialog option={local("chatgpt")} onClose={() => {}} />);
    expect(screen.queryByText(/No terminal\?/)).toBeNull();
    expect(dialog("chatgpt").textContent).toContain("Once it's connected, send this in ChatGPT");
  });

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

  it("gives an address to copy, its steps in order, and copies it on the way to the agent's page", () => {
    const option = local("chatgpt");
    render(<ConnectAgentDialog option={option} onClose={() => {}} />);
    expect(dialog("chatgpt").textContent).toContain("http://localhost:3006/mcp");
    const steps = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(steps).toEqual(option.steps);
    fireEvent.click(screen.getByRole("button", { name: "Open ChatGPT" }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("http://localhost:3006/mcp");
    expect(opened).toEqual(["https://chatgpt.com/plugins"]);
  });

  it("opens Claude's directory for markbase.so", () => {
    render(<ConnectAgentDialog option={hosted("claude")} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Open Claude" }));
    expect(opened).toEqual(["https://claude.ai/plugins/id/plugin_01FsFmEim5BcogisbMdc24DK?via=directory"]);
    expect(dialog("claude").textContent).toContain("Add the plugin, then connect Markbase and sign in.");
  });

  it("hands an app link to openLink, with the by-hand setup behind a link", () => {
    const openLink = vi.fn();
    render(<ConnectAgentDialog option={local("cursor")} onClose={() => {}} openLink={openLink} />);
    fireEvent.click(screen.getByRole("button", { name: "Open in Cursor" }));
    expect(openLink).toHaveBeenCalledWith(expect.stringMatching(/^cursor:\/\//));
    expect(dialog("cursor").textContent).not.toContain("mcpServers");
    fireEvent.click(screen.getByRole("button", { name: "Didn't open? Set up by hand" }));
    expect(dialog("cursor").textContent).toContain("mcpServers");
    expect(screen.getByRole("link", { name: /Don't have Cursor\? Get it/ })).toBeTruthy();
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
