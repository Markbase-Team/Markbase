// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import type { StreamChunk } from "@markbase/agent";
import type { Permission } from "@markbase/agent/core/permissions";
import type { AgentPort } from "../../src/ui/ports";
import { fakeNavigation, withNavigation } from "./fakes";
import { clearCurrentSession } from "../../src/ui/agent-session-store";

// What an agent may reach: the switches, and the request in its conversation.

let agent: AgentPort;
vi.mock("../../src/ui/ports", async (real) => ({ ...(await real<typeof import("../../src/ui/ports")>()), localAgent: (a: AgentPort) => a, useDocsPorts: () => ({ agent, links: { openExternal: () => {} } }) }));
const { AgentChatDock } = await import("../../src/ui/agent-chat-dock");
const { PermissionsTab } = await import("../../src/ui/agent-permissions");

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollTo ??= () => {};
});
afterEach(() => {
  cleanup();
  clearCurrentSession("v1");
});

async function draw() {
  let hear: (c: StreamChunk) => void = () => {};
  let finish: (r: { ok: boolean }) => void = () => {};
  const kept: Record<string, Permission[]> = { claude: [], codex: ["downloads"], grok: [] };
  const start = vi.fn(async (_id: string, _p: { message: string }) => ({ ok: true }));
  const set = vi.fn(async (a: string, p: Permission, on: boolean) => {
    kept[a] = on ? [...kept[a], p] : kept[a].filter((x) => x !== p);
    return { ok: true };
  });
  agent = {
    signIn: { status: async () => ({ loggedIn: true }), onEvent: () => () => {} },
    chat: { start, cancel() {}, close() {}, onChunk: (_: string, cb: typeof hear) => ((hear = cb), () => {}), onEnd: (_: string, cb: typeof finish) => ((finish = cb), () => {}) },
    sessions: { list: async () => [], get: async () => null, save: async () => {}, transcript: async () => [] },
    permissions: { get: async () => structuredClone(kept), set },
  } as unknown as AgentPort;
  // As they stand in the window: the tab, and the conversation beside it.
  render(
    withNavigation(
      fakeNavigation(),
      <>
        <PermissionsTab />
        <AgentChatDock vaultId="v1" agentName="Claude Code" />
      </>
    )
  );
  await act(async () => {});
  return {
    set,
    sent: () => start.mock.calls.map(([, p]) => p.message),
    refuse: (...permissions: Permission[]) => act(async () => hear({ type: "refused", permissions })),
    end: () => act(async () => finish({ ok: true })),
  };
}
const press = (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
const flip = (name: string) => act(async () => void fireEvent.click(screen.getByRole("switch", { name })));
const on = (name: string) => screen.getByRole("switch", { name }).getAttribute("aria-checked");

it("asks in the conversation in the agent's name, and goes on once it is allowed", async () => {
  const { refuse, set, sent } = await draw();
  await refuse("desktop", "documents");
  expect(screen.getByRole("group", { name: "Claude needs your permission" }).textContent).toContain("Claude tried to open your Desktop folder.");
  await press("Allow: Desktop");
  expect(set).toHaveBeenCalledWith("claude", "desktop", true);
  // Not before everything is answered.
  expect(sent()).toEqual([]);
  await press("Keep off: Documents");
  expect(sent()).toEqual(["I turned this on for you: Desktop. Go on."]);
  expect(screen.queryByRole("group", { name: /needs your permission/ })).toBeNull();
});

it("does not ask again in a conversation for what was kept off, and sends nothing", async () => {
  const { refuse, sent } = await draw();
  await refuse("desktop");
  await press("Keep off: Desktop");
  await refuse("desktop");
  expect(screen.queryByRole("group", { name: /needs your permission/ })).toBeNull();
  expect(sent()).toEqual([]);
});

it("goes on when what it asked for is turned on in the tab, which shows what was allowed in the conversation", async () => {
  const { refuse, sent } = await draw();
  await refuse("desktop", "documents");
  await flip("Desktop");
  expect(screen.queryByRole("button", { name: "Allow: Desktop" })).toBeNull();
  expect(sent()).toEqual([]);
  await press("Allow: Documents");
  expect(on("Documents")).toBe("true");
  expect(sent()).toEqual(["I turned this on for you: Desktop, Documents. Go on."]);
});

it("is one click from the conversation, at the agent talked to, each agent with its own", async () => {
  const { refuse, set } = await draw();
  await flip("Downloads");
  expect(set).toHaveBeenCalledWith("claude", "downloads", true);
  expect(on("Downloads")).toBe("true");
  await act(async () => void fireEvent.mouseDown(screen.getByRole("tab", { name: "Codex" }), { button: 0 }));
  expect(on("Downloads")).toBe("true");
  expect(on("Desktop")).toBe("false");
  await refuse("desktop");
  // The shield and the request's own link.
  const links = screen.getAllByRole("link", { name: "Claude’s permissions" });
  expect(links.map((l) => l.getAttribute("href"))).toEqual(["/permissions", "/permissions"]);
  for (const link of links) {
    await act(async () => void fireEvent.mouseDown(screen.getByRole("tab", { name: "Codex" }), { button: 0 }));
    expect(screen.getByRole("tab", { name: "Codex" }).getAttribute("aria-selected")).toBe("true");
    await act(async () => void fireEvent.click(link));
    expect(screen.getByRole("tab", { name: "Claude" }).getAttribute("aria-selected")).toBe("true");
  }
});
