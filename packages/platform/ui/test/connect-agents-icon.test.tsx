// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// An agent with no mark of its own gets an icon for its kind of app, on a
// tile of the theme's lime (--primary) with its foreground.

vi.mock("../src/agent-logo", () => ({ hasAgentLogo: () => false, AgentLogo: () => null }));
const { ConnectAgents } = await import("../src/connect-agents");

afterEach(() => cleanup());

describe("ConnectAgents without agent marks", () => {
  it("draws each option's icon on a lime tile", () => {
    render(<ConnectAgents mcpUrl="https://markbase.so/mcp" footer={false} />);
    const button = screen.getByText("Claude Code").closest("button")!;
    const tile = button.querySelector("span")!;
    expect(tile.className).toContain("bg-primary");
    expect(tile.className).toContain("text-primary-foreground");
    expect(button.innerHTML).not.toMatch(/#e5ff6e/i);
  });
});
