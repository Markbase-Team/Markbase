// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import type { AgentPort, AgentSignInEvent } from "../../src/ui/ports";

// The chat in the sidebar when Claude is not signed in: it offers the sign-in,
// in the page, and takes no message until then.

let agent: AgentPort;
vi.mock("../../src/ui/ports", async (real) => ({ ...(await real<typeof import("../../src/ui/ports")>()), useDocsPorts: () => ({ agent, links: { openExternal: () => {} } }) }));
const track = vi.fn();
vi.mock("../../src/funnels", () => ({ docsFunnel: { track: (...a: [string, string, object?]) => track(...a) } }));
const { AgentChatDock } = await import("../../src/ui/agent-chat-dock");

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  track.mockReset();
});

function draw(loggedIn: boolean, start = vi.fn(async () => ({ ok: true }) as { ok: boolean; error?: string })) {
  const heard = new Set<(e: AgentSignInEvent) => void>();
  const signIn = {
    status: vi.fn(async () => ({ loggedIn })),
    start: vi.fn(),
    submitCode: vi.fn(),
    cancel: vi.fn(),
    onEvent: (cb: (e: AgentSignInEvent) => void) => {
      heard.add(cb);
      return () => void heard.delete(cb);
    },
  };
  const off = () => () => {};
  agent = { signIn, chat: { start, cancel() {}, close() {}, onChunk: off, onEnd: off }, sessions: {} } as unknown as AgentPort;
  render(<AgentChatDock vaultId="v1" agentName="Claude Code" />);
  return { signIn, start, emit: (e: AgentSignInEvent) => act(() => heard.forEach((cb) => cb(e))) };
}
const box = () => screen.getByRole("textbox") as HTMLTextAreaElement;

it("signed out: no message can be typed, and the sign-in opens here", async () => {
  const { signIn, emit } = draw(false);
  const button = await screen.findByRole("button", { name: "Sign in to Claude" });
  expect(box().disabled).toBe(true);
  fireEvent.click(button);
  fireEvent.click(screen.getByText("Claude plan"));
  expect(signIn.start).toHaveBeenCalledWith("subscription");
  // A sign-in that failed is not a connected agent.
  emit({ type: "done", ok: false, error: "No." });
  expect(track).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Claude plan"));
  emit({ type: "done", ok: true });
  expect(track.mock.calls).toEqual([["local_agent.connect", "desktop", { agent: "claude" }]]);
  await waitFor(() => expect(screen.queryByText("Sign in to Claude")).toBeNull());
  expect(box().disabled).toBe(false);
  // And out again, from Settings.
  emit({ type: "signed-out" });
  expect(screen.getByRole("button", { name: "Sign in to Claude" })).toBeTruthy();
  expect(box().disabled).toBe(true);
});

it("signed out behind its back: the message comes back to the box, with the sign-in, not an error code", async () => {
  const start = vi.fn(async () => ({ ok: false, error: "claude-not-connected" }));
  draw(true, start);
  await act(async () => {});
  fireEvent.change(box(), { target: { value: "Hey" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(await screen.findByRole("button", { name: "Sign in to Claude" })).toBeTruthy();
  expect(start).toHaveBeenCalledTimes(1);
  expect(box().value).toBe("Hey");
  expect(box().disabled).toBe(true);
  expect(screen.queryByText(/claude-not-connected|Sending it again/)).toBeNull();
});
