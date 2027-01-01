// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import type { HostedModel } from "@markbase/shared/docs";
import type { AgentPort } from "../../src/ui/ports";

// Choosing the model Markbase's own agent works with, beside the message box.

let agent: AgentPort;
vi.mock("../../src/ui/ports", () => ({ useDocsPorts: () => ({ agent, links: { openExternal: () => {} } }) }));
const { AgentChatDock } = await import("../../src/ui/agent-chat-dock");

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollTo ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

const sonnet: HostedModel = { id: "sonnet", name: "Claude Sonnet", maker: "Anthropic", price: { input: 2, output: 10 } };
const opus: HostedModel = { id: "opus", name: "Claude Opus", maker: "Anthropic", price: { input: 4, output: 20 } };
const gpt: HostedModel = { id: "gpt", name: "GPT", maker: "OpenAI", price: { input: 2, output: 10 } };

async function draw(models: HostedModel[]) {
  const start = vi.fn(async (_id: string, _params: { model?: string }) => ({ ok: true }));
  const allowance = { used: 1, limit: 10, closed: null };
  let end: (r: { ok: boolean }) => void = () => {};
  agent = {
    hosted: { current: () => allowance, models: () => models, onChange: () => () => {}, read: async () => {} },
    signIn: { status: async () => ({ loggedIn: true }), onEvent: () => () => {} },
    chat: { start, cancel() {}, close() {}, onChunk: () => () => {}, onEnd: (_: string, cb: typeof end) => ((end = cb), () => {}) },
    sessions: { list: async () => [], get: async () => null, save: async () => {}, transcript: async () => null },
  } as unknown as AgentPort;
  render(<AgentChatDock vaultId="v1" agentName="Markbase" />);
  await act(async () => {});
  const ask = async (text: string) => {
    fireEvent.change(screen.getByRole("textbox"), { target: { value: text } });
    await act(async () => void fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" }));
    await act(async () => end({ ok: true }));
  };
  return { ask, asked: () => start.mock.calls.map(([, p]) => p.model) };
}
const picker = () => screen.queryByRole("button", { name: /^Model: / });
const open = () => fireEvent.keyDown(picker()!, { key: "Enter" });

it("answers with the model they choose, in the same conversation, and remembers it", async () => {
  const { ask, asked } = await draw([sonnet, opus, gpt]);
  expect(picker()!.textContent).toBe("Claude Sonnet");
  await ask("Hi");
  open();
  // Only what costs more than the usual one says so.
  expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Claude Sonnet", "Claude OpusUses up free requests sooner", "GPT"]);
  expect(screen.getByText("OpenAI")).toBeTruthy();
  fireEvent.click(screen.getByRole("menuitem", { name: "GPT" }));
  expect(screen.getByText("Hi")).toBeTruthy();
  await ask("And now?");
  expect(asked()).toEqual([undefined, "gpt"]);
  cleanup();

  await draw([sonnet, opus, gpt]);
  expect(picker()!.textContent).toBe("GPT");
  cleanup();

  // One that is not offered any more is not asked for.
  const later = await draw([sonnet, opus]);
  expect(picker()!.textContent).toBe("Claude Sonnet");
  await later.ask("Hi");
  expect(later.asked()).toEqual([undefined]);
});

it("shows no choice where there is none", async () => {
  const { ask, asked } = await draw([sonnet]);
  expect(picker()).toBeNull();
  await ask("Hi");
  expect(asked()).toEqual([undefined]);
});
