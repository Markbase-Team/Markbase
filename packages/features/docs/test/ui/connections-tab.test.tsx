// @vitest-environment jsdom
import "./setup";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CONNECTIONS_TAB, isSpecialTab, specialTitle } from "../../src/ui/special-tabs";

// The Connections tab: the agents connected to the account first (Connected,
// with when each was last used) and the rest with a highlighted Connect that
// opens a dialog; then the vault's webhooks, only while `runbooks` is on, and
// nothing at all while `connections` is off. And the ids that mark a tab as
// one of the vault's own views rather than a document. The flags, the agent
// list, the site's address and the webhook API are faked.

let flags: string[] = ["runbooks"];
vi.mock("@markbase/ui/flags", () => ({ useFlag: (name: string) => flags.includes(name) }));
let agents: { agent: string; last_used_at: string | null }[] | null = [];
vi.mock("@markbase/ui/agents", () => ({ useConnectedAgents: () => agents }));
let origin: string | null = "http://localhost:3006";
vi.mock("../../src/ui/site-origin", () => ({ useSiteOrigin: () => origin }));
let desktop = false;
vi.mock("@markbase/shared/host", () => ({ isDesktopApp: () => desktop }));
let phone = false;
vi.mock("@markbase/ui/use-phone", () => ({ usePhone: () => phone }));
const json = vi.fn(async (_path: string) => ({ webhooks: [] }));
vi.mock("@markbase/shared/api-client", () => ({ api: { json: (path: string) => json(path) } }));

const { ConnectionsTab } = await import("../../src/ui/connections-tab");
const { DocsPortsProvider, browserDocsPorts } = await import("../../src/ui/ports");

beforeEach(() => {
  flags = ["runbooks"];
  agents = [];
  origin = "http://localhost:3006";
  desktop = false;
  phone = false;
  json.mockClear();
});

const row = (id: string) => screen.getByTestId(`agent-${id}`);
const order = () => screen.getAllByTestId(/^agent-/).map((el) => el.dataset.testid);

describe("special tabs", () => {
  it("know Connections, and nothing else", () => {
    expect(isSpecialTab(CONNECTIONS_TAB)).toBe(true);
    expect(specialTitle(CONNECTIONS_TAB)).toBe("Connections");
    expect(isSpecialTab("0b7c6f5e-2a7e-4e43-9a51-6b1c7a0e9d10")).toBe(false);
    expect(isSpecialTab(null)).toBe(false);
    expect(specialTitle("0b7c6f5e")).toBe("");
  });
});

describe("ConnectionsTab's agents", () => {
  it("lists the connected agents first, then the rest with Connect", async () => {
    agents = [
      { agent: "codex", last_used_at: new Date(Date.now() - 2 * 3600_000).toISOString() },
      { agent: "chatgpt", last_used_at: null },
    ];
    render(<ConnectionsTab vaultId="v1" />);
    expect(screen.getByRole("heading", { name: "Connections" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: /Agents/ }).textContent).toContain("Your account");
    expect(order()).toEqual(["agent-chatgpt", "agent-codex", "agent-claude", "agent-claude-code", "agent-cursor", "agent-vscode"]);
    expect(row("codex").textContent).toContain("Used 2 hours ago");
    expect(row("codex").textContent).toContain("Connected");
    expect(within(row("codex")).queryByRole("button")).toBeNull();
    expect(row("chatgpt").textContent).toContain("Custom plugin");
    expect(row("chatgpt").textContent).toContain("Connected");
    expect(within(row("cursor")).getByRole("button", { name: "Connect Cursor" })).toBeTruthy();
  });

  it("leaves ChatGPT out on a phone, unless it is already connected", () => {
    phone = true;
    const { unmount } = render(<ConnectionsTab vaultId="v1" />);
    expect(order()).toEqual(["agent-claude", "agent-claude-code", "agent-codex", "agent-cursor", "agent-vscode"]);
    unmount();
    agents = [{ agent: "chatgpt", last_used_at: null }];
    render(<ConnectionsTab vaultId="v1" />);
    expect(order()[0]).toBe("agent-chatgpt");
  });

  it("opens an agent's dialog from Connect, and closes it", () => {
    render(<ConnectionsTab vaultId="v1" />);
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
        <ConnectionsTab vaultId="v1" />
      </DocsPortsProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: "Connect Cursor" }));
    fireEvent.click(screen.getByRole("button", { name: "Open in Cursor" }));
    expect(openExternal).toHaveBeenCalledWith(expect.stringMatching(/^cursor:\/\//));
  });

  it("waits for the agents and the site's address", () => {
    agents = null;
    const { unmount } = render(<ConnectionsTab vaultId="v1" />);
    expect(screen.getByLabelText("Loading")).toBeTruthy();
    unmount();
    agents = [];
    origin = null;
    render(<ConnectionsTab vaultId="v1" />);
    expect(screen.getByLabelText("Loading")).toBeTruthy();
  });

  it("lists the agents with no flag on", () => {
    flags = [];
    render(<ConnectionsTab vaultId="v1" />);
    expect(screen.getByTestId("agent-claude")).toBeTruthy();
  });
});
