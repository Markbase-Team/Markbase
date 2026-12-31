// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import type { AgentReadiness, ChatSessionMeta, StreamChunk } from "@markbase/agent";
import type { AgentPort } from "../../src/ui/ports";
import { clearCurrentSession, getCurrentSession } from "../../src/ui/agent-session-store";
import { chooseChatAgent } from "../../src/ui/chat-agent";

// Choosing who the agent panel talks to: Claude, Codex or Grok.

let agent: AgentPort;
vi.mock("../../src/ui/ports", () => ({ localAgent: (a: AgentPort) => a, useDocsPorts: () => ({ agent, links: { openExternal: () => {} } }) }));
const { AgentChatDock } = await import("../../src/ui/agent-chat-dock");

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollTo ??= () => {};
});
afterEach(() => {
  cleanup();
  clearCurrentSession("v1");
  chooseChatAgent("claude", "v1");
});

async function draw({ readiness = "ready" as AgentReadiness, past = [] as ChatSessionMeta[] } = {}) {
  let hear: (c: StreamChunk) => void = () => {};
  let finish: (r: { ok: boolean; error?: string }) => void = () => {};
  const port = {
    start: vi.fn(async (_id: string, _p: { message: string; agent?: string; resume?: string }) => ({ ok: true }) as { ok: boolean; error?: string }),
    close: vi.fn(),
    open: vi.fn(async () => ({ ok: true })),
    save: vi.fn(async () => {}),
    transcript: vi.fn(async () => []),
    ready: vi.fn(async () => readiness),
  };
  agent = {
    signIn: { status: async () => ({ loggedIn: true }), onEvent: () => () => {} },
    open: port.open,
    chat: { start: port.start, cancel() {}, close: port.close, onChunk: (_: string, cb: typeof hear) => ((hear = cb), () => {}), onEnd: (_: string, cb: typeof finish) => ((finish = cb), () => {}) },
    sessions: { list: async () => past, get: async () => null, save: port.save, transcript: port.transcript },
    installed: { readiness: port.ready },
  } as unknown as AgentPort;
  render(<AgentChatDock vaultId="v1" agentName="Claude Code" />);
  await act(async () => {});
  return {
    ...port,
    say: (...cs: StreamChunk[]) => act(async () => cs.forEach((c) => hear(c))),
    end: () => act(async () => finish({ ok: true })),
    asked: () => port.start.mock.calls.map(([, p]) => [p.agent, p.message, p.resume]),
  };
}
const box = () => screen.getByRole("textbox") as HTMLTextAreaElement;
async function type(text: string) {
  fireEvent.change(box(), { target: { value: text } });
  await act(async () => void fireEvent.keyDown(box(), { key: "Enter" }));
}
async function openMenu(button: string) {
  const trigger = screen.getByRole("button", { name: button });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "Enter" });
  return within(await screen.findByRole("menu"));
}
async function pick(from: string, to: string) {
  const menu = await openMenu(`Agent: ${from}`);
  await act(async () => void fireEvent.click(menu.getByText(to)));
}

it("another agent starts a conversation of its own, and is there the next time", async () => {
  const { asked, say, end, close, save } = await draw();
  await type("Hi Claude");
  await say({ type: "session", sessionId: "c1" }, { type: "text", content: "Hello from Claude" });
  expect((screen.getByRole("button", { name: "Agent: Claude" }) as HTMLButtonElement).disabled).toBe(true);
  await end();
  await pick("Claude", "Codex");
  expect(screen.queryByText("Hello from Claude")).toBeNull();
  expect(close).toHaveBeenCalledTimes(1);
  expect(box().placeholder).toBe("Message Codex");
  await type("Hi Codex");
  await say({ type: "session", sessionId: "x1" });
  await end();
  expect(asked()).toEqual([["claude", "Hi Claude", undefined], ["codex", "Hi Codex", undefined]]);
  expect(save.mock.lastCall).toMatchObject(["v1", { agent: "codex", sessionId: "x1" }]);
  cleanup();
  await draw();
  expect(screen.getByRole("button", { name: "Agent: Codex" })).toBeTruthy();
});

it("chosen from the menu above a document during a run, it waits for the run to end, and what was queued goes to it", async () => {
  const { asked, say, end } = await draw();
  await type("One");
  await say({ type: "session", sessionId: "c1" });
  await type("Two");
  await act(async () => chooseChatAgent("grok", "v1"));
  expect(screen.getByRole("button", { name: "Agent: Claude" })).toBeTruthy();
  await end();
  expect(asked()).toEqual([["claude", "One", undefined], ["grok", "Two", undefined]]);
  expect(screen.getByRole("button", { name: "Agent: Grok" })).toBeTruthy();
  expect(screen.queryByText("One")).toBeNull();
});

it("a past conversation opens with the agent it was with", async () => {
  const meta: ChatSessionMeta = { id: "r", agent: "grok", sessionId: "g1", vaultId: "v1", docIds: [], title: "Launch", createdAt: "2026-12-30T00:00:00Z", updatedAt: "2026-12-30T00:00:00Z", preview: "" };
  const { transcript, asked } = await draw({ past: [meta] });
  const menu = await openMenu("Chat history");
  await act(async () => void fireEvent.click(await menu.findByText("Launch")));
  expect(transcript).toHaveBeenCalledWith("v1", "g1", "grok");
  expect(getCurrentSession("v1")?.agent).toBe("grok");
  await type("And now?");
  expect(asked()).toEqual([["grok", "And now?", "g1"]]);
});

it("signed out: it opens to sign in, and can be asked once they are back", async () => {
  const { ready, open } = await draw({ readiness: "signed-out" });
  await pick("Claude", "Codex");
  expect(box().disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Sign in to Codex" }));
  expect(open).toHaveBeenCalledWith("codex", "v1");
  ready.mockResolvedValue("ready");
  await act(async () => void window.dispatchEvent(new Event("focus")));
  expect(screen.queryByRole("button", { name: "Sign in to Codex" })).toBeNull();
  expect(box().disabled).toBe(false);
});

it("not installed: it says what to run", async () => {
  await draw({ readiness: "not-installed" });
  await pick("Claude", "Grok");
  expect(screen.getByText("npm install -g @xai-official/grok")).toBeTruthy();
});

it("signed out behind its back, the message comes back to the box", async () => {
  const { start, ready } = await draw();
  await pick("Claude", "Codex");
  start.mockResolvedValue({ ok: false, error: "agent-not-ready" });
  ready.mockResolvedValue("signed-out");
  await type("Hey");
  expect(box().value).toBe("Hey");
  expect(screen.getByRole("button", { name: "Sign in to Codex" })).toBeTruthy();
});

it("a new chat is a new process, so that it does not remember the last one", async () => {
  const { say, end, close } = await draw();
  await type("One");
  await say({ type: "session", sessionId: "c1" });
  await end();
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "New chat" })));
  expect(close).toHaveBeenCalledTimes(1);
});
