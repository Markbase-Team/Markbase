// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CONNECTIONS_TAB, DEVELOPER_TAB, isSpecialTab, specialTitle, WEBHOOKS_TAB } from "../../src/ui/special-tabs";

// The Connections tab: the agents connected to the account first (Connected,
// with when each was last used) and the rest with a highlighted Connect that
// opens a dialog, and none of the vault's webhooks, which have a tab of their
// own. And the ids that mark a tab as one of these views rather than a
// document. The agent list and the site's address are faked.

let agents: { agent: string; last_used_at: string | null; maybeGrokBot?: true }[] | null = [];
const disconnectAgent = vi.fn(async (_agent: string) => {});
vi.mock("@markbase/ui/agents", () => ({ useConnectedAgents: () => agents, disconnectAgent: (agent: string) => disconnectAgent(agent) }));
const toasts = { success: vi.fn(), error: vi.fn() };
vi.mock("sonner", () => ({ toast: toasts }));
let origin: string | null = "http://localhost:3006";
vi.mock("../../src/ui/site-origin", () => ({ useSiteOrigin: () => origin }));
let desktop = false;
vi.mock("@markbase/shared/host", () => ({ isDesktopApp: () => desktop }));
let phone = false;
vi.mock("@markbase/ui/use-phone", () => ({ usePhone: () => phone }));

let marknet = false;
vi.mock("@markbase/ui/flags", () => ({ useFlag: (name: string) => name === "marknet" && marknet }));
const grokBot = { signedIn: null, reach: "none" };
vi.mock("@markbase/shared/api-client", async (original) => ({ ...(await original<typeof import("@markbase/shared/api-client")>()), api: { json: async () => grokBot } }));

const { ConnectionsTab } = await import("../../src/ui/connections-tab");
const { DocsPortsProvider, browserDocsPorts } = await import("../../src/ui/ports");

beforeEach(() => {
  agents = [];
  origin = "http://localhost:3006";
  desktop = false;
  phone = false;
  marknet = false;
  disconnectAgent.mockReset();
  disconnectAgent.mockResolvedValue(undefined);
  toasts.success.mockClear();
  toasts.error.mockClear();
});

const row = (id: string) => screen.getByTestId(`agent-${id}`);
const order = () => screen.getAllByTestId(/^agent-/).map((el) => el.dataset.testid);

describe("special tabs", () => {
  it("know Connections, Webhooks and Developer, and nothing else", () => {
    expect(isSpecialTab(CONNECTIONS_TAB)).toBe(true);
    expect(specialTitle(CONNECTIONS_TAB)).toBe("Connections");
    expect(isSpecialTab(WEBHOOKS_TAB)).toBe(true);
    expect(specialTitle(WEBHOOKS_TAB)).toBe("Webhooks");
    expect(isSpecialTab(DEVELOPER_TAB)).toBe(true);
    expect(specialTitle(DEVELOPER_TAB)).toBe("Developer");
    expect(isSpecialTab("0b7c6f5e-2a7e-4e43-9a51-6b1c7a0e9d10")).toBe(false);
    expect(isSpecialTab(null)).toBe(false);
    expect(specialTitle("0b7c6f5e")).toBe("");
  });
});

describe("ConnectionsTab's agents", () => {
  it("say where Cursor may be Grok Bot, before it is disconnected", async () => {
    agents = [{ agent: "cursor", last_used_at: null, maybeGrokBot: true }, { agent: "codex", last_used_at: null }];
    render(<ConnectionsTab />);
    expect(row("cursor").textContent).toContain("may be Grok Bot");
    expect(row("codex").textContent).not.toContain("Grok Bot");
    fireEvent.click(within(row("cursor")).getByRole("button", { name: "Disconnect Cursor" }));
    expect(screen.getByTestId("disconnect-cursor").textContent).toContain("may disconnect Grok Bot");
  });

  it("have Grok Bot among them, with where its webhook goes, for an account with Marknet", async () => {
    const { unmount } = render(<ConnectionsTab />);
    await act(async () => {});
    expect(screen.queryByTestId("grok-bot")).toBeNull();
    unmount();
    marknet = true;
    render(<ConnectionsTab />);
    fireEvent.click(within(await screen.findByTestId("grok-bot")).getByRole("button"));
    expect(screen.getByLabelText("URL")).toBeTruthy();
    expect(screen.getByLabelText("Key")).toBeTruthy();
  });

  it("lists the connected agents first, then the rest with Connect", async () => {
    agents = [
      { agent: "codex", last_used_at: new Date(Date.now() - 2 * 3600_000).toISOString() },
      { agent: "chatgpt", last_used_at: null },
    ];
    render(<ConnectionsTab />);
    expect(screen.getByRole("heading", { name: "Connections" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: /Agents/ }).textContent).toContain("Your account");
    expect(order()).toEqual(["agent-chatgpt", "agent-codex", "agent-claude", "agent-claude-code", "agent-cursor", "agent-vscode"]);
    expect(row("codex").textContent).toContain("Used 2 hours ago");
    expect(row("codex").textContent).toContain("Connected");
    expect(within(row("codex")).queryByRole("button", { name: "Connect Codex" })).toBeNull();
    expect(within(row("codex")).getByRole("button", { name: "Disconnect Codex" })).toBeTruthy();
    expect(row("chatgpt").textContent).toContain("Custom plugin");
    expect(row("chatgpt").textContent).toContain("Connected");
    expect(within(row("cursor")).getByRole("button", { name: "Connect Cursor" })).toBeTruthy();
  });

  it("leaves ChatGPT out on a phone, unless it is already connected", () => {
    phone = true;
    const { unmount } = render(<ConnectionsTab />);
    expect(order()).toEqual(["agent-claude", "agent-claude-code", "agent-codex", "agent-cursor", "agent-vscode"]);
    unmount();
    agents = [{ agent: "chatgpt", last_used_at: null }];
    render(<ConnectionsTab />);
    expect(order()[0]).toBe("agent-chatgpt");
  });

  it("disconnects a connected agent after asking, and says so", async () => {
    agents = [{ agent: "codex", last_used_at: null }];
    render(<ConnectionsTab />);
    expect(within(row("cursor")).queryByRole("button", { name: /Disconnect/ })).toBeNull();
    fireEvent.click(within(row("codex")).getByRole("button", { name: "Disconnect Codex" }));
    const ask = screen.getByTestId("disconnect-codex");
    expect(ask.textContent).toContain("Disconnect Codex?");
    fireEvent.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByTestId("disconnect-codex")).toBeNull();
    expect(disconnectAgent).not.toHaveBeenCalled();

    fireEvent.click(within(row("codex")).getByRole("button", { name: "Disconnect Codex" }));
    await act(async () => {
      fireEvent.click(within(screen.getByTestId("disconnect-codex")).getByRole("button", { name: "Disconnect" }));
    });
    expect(disconnectAgent).toHaveBeenCalledWith("codex");
    expect(toasts.success).toHaveBeenCalledWith("Codex disconnected.");
    expect(screen.queryByTestId("disconnect-codex")).toBeNull();
  });

  it("keeps asking when the disconnect fails, and closes on Escape", async () => {
    agents = [{ agent: "chatgpt", last_used_at: null }];
    disconnectAgent.mockRejectedValue(new Error("offline"));
    render(<ConnectionsTab />);
    fireEvent.click(screen.getByRole("button", { name: "Disconnect ChatGPT" }));
    await act(async () => {
      fireEvent.click(within(screen.getByTestId("disconnect-chatgpt")).getByRole("button", { name: "Disconnect" }));
    });
    expect(toasts.error).toHaveBeenCalledWith("Couldn't disconnect ChatGPT. Try again.");
    const ask = screen.getByTestId("disconnect-chatgpt");
    fireEvent.keyDown(ask, { key: "Escape" });
    expect(screen.queryByTestId("disconnect-chatgpt")).toBeNull();
  });

  it("opens an agent's dialog from Connect, and closes it", () => {
    render(<ConnectionsTab />);
    fireEvent.click(screen.getByRole("button", { name: "Connect Claude Code" }));
    const dialog = screen.getByTestId("agent-dialog-claude-code");
    expect(dialog.textContent).toContain("http://localhost:3006/mcp");
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByTestId("agent-dialog-claude-code")).toBeNull();
  });

  it("hands an app link to the desktop app", () => {
    desktop = true;
    const openExternal = vi.fn();
    render(
      <DocsPortsProvider value={{ ...browserDocsPorts, links: { ...browserDocsPorts.links, openExternal } }}>
        <ConnectionsTab />
      </DocsPortsProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: "Connect Cursor" }));
    fireEvent.click(screen.getByRole("button", { name: "Open in Cursor" }));
    expect(openExternal).toHaveBeenCalledWith(expect.stringMatching(/^cursor:\/\//));
  });

  it("waits for the agents and the site's address", () => {
    agents = null;
    const { unmount } = render(<ConnectionsTab />);
    expect(screen.getByLabelText("Loading")).toBeTruthy();
    unmount();
    agents = [];
    origin = null;
    render(<ConnectionsTab />);
    expect(screen.getByLabelText("Loading")).toBeTruthy();
  });

  it("leaves the webhooks to their own tab", () => {
    render(<ConnectionsTab />);
    expect(screen.getByTestId("agent-claude")).toBeTruthy();
    expect(screen.queryByTestId("connection-github")).toBeNull();
  });
});
