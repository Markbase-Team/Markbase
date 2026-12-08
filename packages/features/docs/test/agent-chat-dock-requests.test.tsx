// @vitest-environment jsdom
import "./ui/setup";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AgentPort } from "../src/ui/ports";
import { askAgent } from "../src/ui/agent-requests";
import { AgentChatDock } from "../src/ui/agent-chat-dock";
import { withPorts } from "./ui/fakes";

// The chat takes a message asked from outside its composer ("Fix with agent"
// on a flag) and sends it as the person's next message. In a browser, where
// no agent runs, it takes none.

const start = vi.fn(async (_session: string, _params: { prompt: string; vaultId: string; docId?: string }) => ({ ok: true }));
const AGENT = {
  ensureReady: async () => ({ ready: true }),
  open: async () => ({ ok: true }),
  chat: { start, cancel: () => {}, close: () => {}, onChunk: () => () => {}, onEnd: () => () => {} },
  sessions: { list: async () => [], get: async () => null, save: async () => {}, delete: async () => {}, transcript: async () => null },
} as AgentPort;

describe("AgentChatDock and messages asked of the agent", () => {
  it("leaves the message waiting in a browser, and sends it where an agent runs", async () => {
    const web = render(withPorts({ agent: null }, <AgentChatDock vaultId="v1" docId="d1" agentId="claude-code" agentName="Claude Code" />));
    askAgent("Fix the price in Pricing.");
    expect(start).not.toHaveBeenCalled();
    web.unmount();

    render(withPorts({ agent: AGENT }, <AgentChatDock vaultId="v1" docId="d1" agentId="claude-code" agentName="Claude Code" />));
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(start.mock.calls[0][1]).toMatchObject({ prompt: "Fix the price in Pricing.", vaultId: "v1", docId: "d1" });
    expect(await screen.findByText("Fix the price in Pricing.")).not.toBeNull();
  });
});
