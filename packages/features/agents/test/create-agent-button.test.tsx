// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Creating an agent that isn't launched here hands back a token, shown as the
// MCP config line with the shared copy button beside it.

vi.mock("@markbase/ui/navigation", () => ({ useNavigation: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const { CreateAgentButton } = await import("../src/ui/create-agent-button");

// What jsdom lacks and the dialog (Radix) touches.
globalThis.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
};

let writeText: ReturnType<typeof vi.fn>;
beforeEach(() => {
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ session: { id: "s1", session_token: "tok_1" } }), { status: 201 })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CreateAgentButton", () => {
  it("shows the token as the MCP config line, and copies it", async () => {
    render(<CreateAgentButton projects={[]} />);
    fireEvent.click(screen.getByRole("button", { name: /Create agent/ }));
    fireEvent.change(await screen.findByLabelText(/Name/i), { target: { value: "Scout" } });
    await act(async () => {
      fireEvent.submit(screen.getByLabelText(/Name/i).closest("form")!);
    });
    expect(await screen.findByText("MARKBASE_SESSION_TOKEN=tok_1")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Copy the MCP config line" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("MARKBASE_SESSION_TOKEN=tok_1"));
  });
});
