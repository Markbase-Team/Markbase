// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import type { AgentReadiness, ChatSessionMeta, StreamChunk } from "@markbase/agent";
import type { ChatAgent } from "@markbase/agent/core/agents";
import type { AgentPort } from "../../src/ui/ports";
import { clearCurrentSession, getCurrentSession } from "../../src/ui/agent-session-store";
import { resetAgentModels } from "../../src/ui/agent-models";
import { goToAgent, openAgentTab, resetAgentTabs } from "../../src/ui/agent-tabs";

// The tabs of the agent panel: conversations with Claude, Codex and Grok, side by side.

let agent: AgentPort;
vi.mock("../../src/ui/ports", () => ({ localAgent: (a: AgentPort) => (a.hosted ? null : a), useDocsPorts: () => ({ agent, links: { openExternal: () => {} } }) }));
const { AgentTabsPanel } = await import("../../src/ui/agent-tabs-panel");

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollTo ??= () => {};
});
afterEach(() => {
  cleanup();
  clearCurrentSession("v1");
  resetAgentTabs();
  resetAgentModels();
  localStorage.clear();
});

async function draw({ readiness = "ready" as AgentReadiness, past = [] as ChatSessionMeta[], only = false, hosted = false, strip = undefined as HTMLElement | undefined, models = undefined as AgentPort["models"] } = {}) {
  // Each tab's, in the order they were opened.
  const hear: ((c: StreamChunk) => void)[] = [];
  const finish: ((r: { ok: boolean; error?: string }) => void)[] = [];
  const port = {
    start: vi.fn(async (_id: string, _p: { message: string; agent?: string; model?: string; resume?: string }) => ({ ok: true }) as { ok: boolean; error?: string }),
    close: vi.fn(),
    open: vi.fn(async () => ({ ok: true })),
    save: vi.fn(async () => {}),
    transcript: vi.fn(async () => []),
    ready: vi.fn(async () => readiness),
    update: vi.fn(async (_: string) => ({ ok: true }) as { ok: boolean; error?: string }),
  };
  agent = {
    signIn: { status: async () => ({ loggedIn: true }), onEvent: () => () => {} },
    open: port.open,
    chat: { start: port.start, cancel() {}, close: port.close, onChunk: (_: string, cb: (typeof hear)[0]) => (hear.push(cb), () => {}), onEnd: (_: string, cb: (typeof finish)[0]) => (finish.push(cb), () => {}) },
    sessions: { list: async () => past, get: async () => null, save: port.save, transcript: port.transcript },
    ...(!only && !hosted && { installed: { readiness: port.ready, update: port.update } }),
    ...(models && { models }),
    ...(hosted && { hosted: { current: () => null, onChange: () => () => {}, read: async () => {} } }),
  } as unknown as AgentPort;
  render(<AgentTabsPanel vaultId="v1" agentName="Claude Code" strip={strip} />);
  await act(async () => {});
  return {
    ...port,
    say: (tab: number, ...cs: StreamChunk[]) => act(async () => cs.forEach((c) => hear[tab](c))),
    end: (tab: number) => act(async () => finish[tab]({ ok: true })),
    asked: () => port.start.mock.calls.map(([, p]) => [p.agent, p.message, p.resume]),
  };
}
/** The tabs in order, the one shown with a star. */
const tabs = () => [...document.querySelectorAll("button[aria-label]:has(> .truncate)")].map((t) => `${t.getAttribute("aria-label")}${t.hasAttribute("aria-current") ? "*" : ""}`);
/** What is shown. The others are there, out of sight by a class jsdom has no styles for. */
const panel = () => within(screen.getAllByRole("group").find((p) => p.classList.contains("absolute") && !p.classList.contains("invisible"))!);
const box = () => panel().getByRole("textbox") as HTMLTextAreaElement;
async function type(text: string) {
  fireEvent.change(box(), { target: { value: text } });
  await act(async () => void fireEvent.keyDown(box(), { key: "Enter" }));
}
async function openMenu(button: string) {
  const trigger = screen.getAllByRole("button", { name: button }).at(-1)!;
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "Enter" });
  return within(await screen.findByRole("menu"));
}
/** Another tab with this agent, as choosing it beside the bot button opens one. */
const openTab = (agent: ChatAgent) => act(async () => openAgentTab("v1", agent));

it("Grok asked for while Claude works opens beside it at once, and both go on", async () => {
  const { asked, say, end, close } = await draw();
  await type("Plan the launch");
  await say(0, { type: "session", sessionId: "c1" });
  act(() => goToAgent("v1", "grok", true));
  expect(tabs()).toEqual(["Claude: Plan the launch (working)", "Grok*"]);
  expect(box().placeholder).toBe("Message Grok");
  await type("Hi Grok");
  expect(asked()).toEqual([["claude", "Plan the launch", undefined], ["grok", "Hi Grok", undefined]]);
  await say(0, { type: "text", content: "Claude's answer" });
  await end(0);
  expect(close).not.toHaveBeenCalled();
  expect(tabs()).toEqual(["Claude: Plan the launch", "Grok: Hi Grok (working)*"]);
  fireEvent.click(screen.getByRole("button", { name: "Claude: Plan the launch" }));
  expect(panel().getByText("Claude's answer")).toBeTruthy();
  await type("And then?");
  expect(asked().at(-1)).toEqual(["claude", "And then?", "c1"]);
});

it("asked for by name, an agent's own tab is shown, and another opens only when it is already in front", async () => {
  await draw();
  act(() => goToAgent("v1", "codex", true));
  act(() => goToAgent("v1", "claude", true));
  expect(tabs()).toEqual(["Claude*", "Codex"]);
  act(() => goToAgent("v1", "claude", false));
  expect(tabs()).toEqual(["Claude*", "Codex"]);
  act(() => goToAgent("v1", "claude", true));
  expect(tabs()).toEqual(["Claude", "Codex", "Claude*"]);
});

it("+ opens another with the agent shown, closing one ends its process, and the last cannot be closed", async () => {
  const { close } = await draw();
  await openTab("codex");
  fireEvent.click(screen.getByRole("button", { name: "New Codex tab" }));
  expect(tabs()).toEqual(["Claude", "Codex", "Codex*"]);
  fireEvent.click(screen.getAllByRole("button", { name: "Close Codex" })[1]);
  expect(tabs()).toEqual(["Claude", "Codex*"]);
  expect(close).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Close Claude" }));
  expect(tabs()).toEqual(["Codex*"]);
  expect(screen.queryByRole("button", { name: /^Close/ })).toBeNull();
});

it("the tabs and their conversations are there when the panel is opened again", async () => {
  const { say, end } = await draw();
  await type("One");
  await say(0, { type: "session", sessionId: "c1" });
  await end(0);
  await openTab("grok");
  await type("Two");
  cleanup();
  const again = await draw();
  // Grok's was cut short before it had a session to come back to.
  expect(tabs()).toEqual(["Claude: One", "Grok*"]);
  expect(again.transcript).toHaveBeenCalledWith("v1", "c1", "claude");
});

it("where only Claude runs, + opens another Claude", async () => {
  await draw({ only: true });
  fireEvent.click(screen.getByRole("button", { name: "New Claude tab" }));
  expect(tabs()).toEqual(["Claude", "Claude*"]);
});

it("puts its tabs in the strip it is given, and none in the panel", async () => {
  const strip = document.body.appendChild(document.createElement("div"));
  await draw({ strip });
  await openTab("grok");
  expect(tabs()).toEqual(["Claude", "Grok*"]);
  expect(within(strip).getByRole("button", { name: "Grok" })).toBeTruthy();
  expect(within(strip).getByRole("button", { name: "New Grok tab" })).toBeTruthy();
  cleanup();
  await draw({ strip, hosted: true });
  expect(within(strip).getByText("Claude Code")).toBeTruthy();
  strip.remove();
});

it("Markbase's own, which answers one at a time, has no tabs", async () => {
  await draw({ hosted: true });
  expect(tabs()).toEqual([]);
  expect(screen.queryByRole("button", { name: /^New .* tab$/ })).toBeNull();
  expect(screen.getByText("Claude Code")).toBeTruthy();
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

it("a past conversation that a tab has open is shown there, not opened twice", async () => {
  const meta: ChatSessionMeta = { id: "r", agent: "claude", sessionId: "c1", vaultId: "v1", docIds: [], title: "One", createdAt: "2026-12-30T00:00:00Z", updatedAt: "2026-12-30T00:00:00Z", preview: "" };
  const { say, end, transcript } = await draw({ past: [meta] });
  await type("One");
  await say(0, { type: "session", sessionId: "c1" });
  await end(0);
  await openTab("grok");
  const menu = await openMenu("Chat history");
  await act(async () => void fireEvent.click(await menu.findByText("One")));
  expect(tabs()).toEqual(["Claude: One*", "Grok"]);
  expect(transcript).not.toHaveBeenCalled();
});

it("signed out: it opens to sign in, and can be asked once they are back", async () => {
  const { ready, open } = await draw({ readiness: "signed-out" });
  await openTab("codex");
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
  await openTab("grok");
  expect(screen.getByText("npm install -g @xai-official/grok")).toBeTruthy();
});

it("too old: it updates it, and can then be asked", async () => {
  const { ready, update } = await draw({ readiness: "outdated" });
  await openTab("codex");
  update.mockResolvedValueOnce({ ok: false, error: "The update did not finish: npm error code EACCES." });
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Update Codex" })));
  expect(screen.getByRole("alert").textContent).toContain("EACCES");
  expect(screen.getByText("npm install -g @openai/codex")).toBeTruthy();
  ready.mockResolvedValue("ready");
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Try again" })));
  expect(update).toHaveBeenLastCalledWith("codex");
  expect(box().disabled).toBe(false);
});

it("a task another agent could not finish says why, with what to do about it", async () => {
  const { say, end, asked, update } = await draw();
  await type("Have Codex check the plan");
  await end(0);
  await say(0, { type: "user_message_start", content: "[Marknet] Codex could not finish\nAbout the task.\n\nInvalid request" } as StreamChunk, { type: "text", content: "Codex bounced it." });
  expect(screen.getByText("The Codex on this Mac is too old")).toBeTruthy();
  await end(0);
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Update Codex" })));
  expect(update).toHaveBeenCalledWith("codex");
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Try again" })));
  expect(asked().at(-1)?.slice(0, 2)).toEqual(["claude", "Send that task to Codex again."]);
  // It has been got past: nothing is offered for it any more.
  await say(0, { type: "text", content: "Sent." });
  await end(0);
  expect(screen.queryByRole("button", { name: /Codex again|Update Codex|Try again/ })).toBeNull();
});

it("a turn that failed is sent again from its error", async () => {
  const { say, end, asked } = await draw();
  await type("Shorten it");
  await say(0, { type: "error", content: "API Error: 529 overloaded_error" });
  await end(0);
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Try again" })));
  expect(asked().map(([, m]) => m)).toEqual(["Shorten it", "Shorten it"]);
});

it("signed out behind its back, the message comes back to the box", async () => {
  const { start, ready } = await draw();
  await openTab("codex");
  start.mockResolvedValue({ ok: false, error: "agent-not-ready" });
  ready.mockResolvedValue("signed-out");
  await type("Hey");
  expect(box().value).toBe("Hey");
  expect(screen.getByRole("button", { name: "Sign in to Codex" })).toBeTruthy();
});

it("a new chat is a new process, so that it does not remember the last one", async () => {
  const { say, end, close } = await draw();
  await type("One");
  await say(0, { type: "session", sessionId: "c1" });
  await end(0);
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "New chat" })));
  expect(close).toHaveBeenCalledTimes(1);
});

const LISTS = {
  claude: { models: [{ id: "default", name: "Default" }, { id: "sonnet", name: "Sonnet", about: "For simpler tasks" }], standard: "default" },
  codex: { models: [{ id: "big", name: "Big" }, { id: "small", name: "Small" }], standard: "big" },
  grok: { models: [{ id: "g1", name: "Grok One" }, { id: "g2", name: "Grok Two" }], standard: "g1" },
};
const pick = async (shown: string, model: RegExp) => {
  const menu = await openMenu(`Model: ${shown}`);
  await act(async () => void fireEvent.click(menu.getByRole("menuitemradio", { name: model })));
};

it("each agent is asked with the model chosen from its own list, which its next tab keeps", async () => {
  const { start, end } = await draw({ models: async (a) => LISTS[a] });
  const sent = () => start.mock.calls.map(([, p]) => p.model);
  await type("One");
  await end(0);
  await pick("Default", /^Sonnet/);
  await type("Two");
  expect(sent()).toEqual(["default", "sonnet"]);
  await openTab("codex");
  await pick("Big", /^Small/);
  await type("Three");
  await openTab("claude");
  expect(panel().getByRole("button", { name: "Model: Sonnet" })).toBeTruthy();
  await openTab("grok");
  await type("Four");
  expect(sent().slice(2)).toEqual(["small", "g1"]);
  cleanup();
  resetAgentTabs();
  await draw({ models: async (a) => LISTS[a] });
  await openTab("codex");
  expect(panel().getByRole("button", { name: "Model: Small" })).toBeTruthy();
});

it("a model the agent no longer lists gives way to its standard one", async () => {
  localStorage.setItem("markbase:chat-models", JSON.stringify({ claude: "gone" }));
  const { start } = await draw({ models: async (a) => LISTS[a] });
  expect(panel().getByRole("button", { name: "Model: Default" })).toBeTruthy();
  await type("One");
  expect(start.mock.calls[0][1].model).toBe("default");
});

it("a list that could not be read is asked for again when the menu is opened", async () => {
  const models = vi.fn(async (a: ChatAgent) => LISTS[a]).mockRejectedValueOnce(new Error("late"));
  const { start } = await draw({ models });
  await type("One");
  expect(start.mock.calls[0][1]).not.toHaveProperty("model");
  await openMenu("Model: Model");
  await act(async () => {});
  expect(screen.getByRole("menuitemradio", { name: /^Sonnet/ })).toBeTruthy();
});

it("there is no model to choose where the app cannot list them, or the agent is not ready", async () => {
  await draw();
  expect(screen.queryByRole("button", { name: /^Model/ })).toBeNull();
  cleanup();
  const models = vi.fn(async (a: ChatAgent) => LISTS[a]);
  await draw({ models, readiness: "signed-out" });
  await openTab("codex");
  expect(panel().queryByRole("button", { name: /^Model/ })).toBeNull();
  expect(models.mock.calls).toEqual([["claude"]]);
});
