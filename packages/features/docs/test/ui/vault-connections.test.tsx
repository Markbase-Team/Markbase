// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NewWebhookSecret as FreshSecret, WebhookConnection as Connection } from "@markbase/shared/docs";

// A vault's webhooks, as the Connections tab shows them under its agents while
// the `runbooks` flag is on: connected first, each line saying the repository
// and the last delivery; a ⋯ menu to copy the URL or rotate the secret (after
// the warning); and Connect, which opens a dialog that asks GitHub for its
// repository and then shows the URL and the secret once. The API is a mock;
// what is under test is what the tab asks for and what it shows.

const json = vi.fn<(path: string, init?: RequestInit) => Promise<FreshSecret | { webhooks: Connection[] }>>();
vi.mock("@markbase/shared/api-client", () => ({ api: { json: (path: string, init?: RequestInit) => json(path, init) } }));
let flags = ["connections", "runbooks"];
vi.mock("@markbase/ui/flags", () => ({ useFlag: (name: string) => flags.includes(name) }));
vi.mock("@markbase/ui/agents", () => ({ useConnectedAgents: () => [] }));
vi.mock("../../src/ui/site-origin", () => ({ useSiteOrigin: () => "https://markbase.so" }));
const toast = { success: vi.fn(), error: vi.fn() };
vi.mock("sonner", () => ({ toast: { success: (m: string) => toast.success(m), error: (m: string) => toast.error(m) } }));

const { ConnectionsTab } = await import("../../src/ui/connections-tab");

const GITHUB: Connection = { id: "w1", source: "github", vault_id: "v1", repository: "acme/api", url: "https://markbase.so/api/v1/webhooks/github/w1", created_at: "2026-11-30T00:00:00Z", last_received_at: null };
const GRAFANA: Connection = { ...GITHUB, id: "w2", source: "grafana", repository: null, url: "https://markbase.so/api/v1/webhooks/grafana/w2", last_received_at: new Date(Date.now() - 5 * 60_000).toISOString() };
const made = (c: Connection, over: Partial<FreshSecret> = {}): FreshSecret => ({ ...c, secret: "mbw_s3cret", created: true, how: `In ${c.source}, paste the URL and the secret.`, ...over });

let listed: Connection[];
let writeText: ReturnType<typeof vi.fn>;

beforeEach(() => {
  flags = ["connections", "runbooks"];
  listed = [];
  json.mockReset().mockImplementation(async (_path, init) => {
    if (!init?.method) return { webhooks: listed };
    const body = JSON.parse(String(init.body)) as { source: "github" | "grafana"; repository?: string };
    const base = body.source === "github" ? { ...GITHUB, repository: body.repository ?? null } : GRAFANA;
    return made(base, { created: !listed.some((c) => c.source === body.source) });
  });
  toast.success.mockReset();
  toast.error.mockReset();
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});

const row = (source: string) => screen.getByTestId(`connection-${source}`);
const text = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();
const sources = () => screen.getAllByTestId(/^connection-/).map((el) => el.dataset.testid);
async function menu(name: string) {
  const trigger = screen.getByRole("button", { name: `${name} options` });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "Enter" });
  await screen.findByRole("menu");
}

describe("the Connections tab's webhooks", () => {
  it("asks for the vault's webhooks and offers Connect on each", async () => {
    render(<ConnectionsTab vaultId="v1" />);
    expect(screen.getByLabelText("Loading webhooks")).toBeTruthy();
    await waitFor(() => expect(sources()).toEqual(["connection-github", "connection-grafana"]));
    expect(json).toHaveBeenCalledWith("/api/v1/docs/webhooks?vault=v1", { cache: "no-store" });
    expect(screen.getByRole("heading", { name: /Webhooks/ }).textContent).toContain("This vault");
    expect(text(row("github"))).toContain("Pull requests and commits");
    expect(text(row("grafana"))).toContain("Incidents");
    expect(within(row("grafana")).getByRole("button", { name: "Connect Grafana OnCall" })).toBeTruthy();
  });

  it("lists connected ones first, saying the repository and the last delivery", async () => {
    listed = [GRAFANA, { ...GITHUB, last_received_at: GRAFANA.last_received_at }];
    const { unmount } = render(<ConnectionsTab vaultId="v1" />);
    await waitFor(() => expect(text(row("github"))).toContain("acme/api · 5 minutes ago"));
    expect(text(row("grafana"))).toContain("Delivered 5 minutes ago");
    unmount();
    listed = [{ ...GRAFANA, last_received_at: null }];
    const second = render(<ConnectionsTab vaultId="v1" />);
    await waitFor(() => expect(sources()).toEqual(["connection-grafana", "connection-github"]));
    expect(text(row("grafana"))).toContain("No deliveries yet");
    second.unmount();
    listed = [GITHUB];
    render(<ConnectionsTab vaultId="v1" />);
    await waitFor(() => expect(text(row("github"))).toContain("acme/api · no deliveries yet"));
  });

  it("connects GitHub with its repository, then shows the URL and the secret once", async () => {
    render(<ConnectionsTab vaultId="v1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Connect GitHub" }));
    const dialog = screen.getByTestId("dialog-github");
    const connect = within(dialog).getByRole("button", { name: "Connect" }) as HTMLButtonElement;
    expect(connect.disabled).toBe(true);
    fireEvent.change(within(dialog).getByPlaceholderText("owner/name"), { target: { value: " acme/api " } });
    expect(connect.disabled).toBe(false);
    fireEvent.click(connect);
    const fresh = await screen.findByTestId("fresh-secret");
    expect(json).toHaveBeenLastCalledWith("/api/v1/docs/webhooks", { method: "POST", body: JSON.stringify({ vault_id: "v1", source: "github", repository: "acme/api" }) });
    expect(text(screen.getByTestId("dialog-github"))).toContain("Set it up in GitHub");
    expect(text(screen.getByTestId("dialog-github"))).toContain("In github, paste the URL and the secret.");
    expect(text(fresh)).not.toContain("old secret");
    expect(within(fresh).getByTestId("secret").textContent).toBe("mbw_s3cret");
    await waitFor(() => expect(text(row("github"))).toContain("acme/api"));
    fireEvent.keyDown(screen.getByTestId("dialog-github"), { key: "Escape" });
    expect(screen.queryByTestId("dialog-github")).toBeNull();
  });

  it("connects Grafana OnCall with nothing to fill in", async () => {
    render(<ConnectionsTab vaultId="v1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Connect Grafana OnCall" }));
    expect(within(screen.getByTestId("dialog-grafana")).queryByPlaceholderText("owner/name")).toBeNull();
    fireEvent.click(within(screen.getByTestId("dialog-grafana")).getByRole("button", { name: "Connect" }));
    expect(await screen.findByTestId("fresh-secret")).toBeTruthy();
    expect(json).toHaveBeenLastCalledWith("/api/v1/docs/webhooks", { method: "POST", body: JSON.stringify({ vault_id: "v1", source: "grafana" }) });
  });

  it("copies a connected webhook's URL from its menu", async () => {
    listed = [GITHUB];
    render(<ConnectionsTab vaultId="v1" />);
    await screen.findByRole("button", { name: "GitHub options" });
    await menu("GitHub");
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy URL" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(GITHUB.url));
    expect(toast.success).toHaveBeenCalledWith("URL copied.");
  });

  it("rotates a secret only after the warning is accepted, and shows the new one", async () => {
    listed = [GRAFANA];
    render(<ConnectionsTab vaultId="v1" />);
    await screen.findByRole("button", { name: "Grafana OnCall options" });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await menu("Grafana OnCall");
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Rotate secret" }));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(confirm.mock.calls[0][0]).toContain("old secret stops working");
    expect(json).toHaveBeenCalledTimes(1);

    confirm.mockReturnValue(true);
    await menu("Grafana OnCall");
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Rotate secret" }));
      await new Promise((r) => setTimeout(r, 0));
    });
    const fresh = await screen.findByTestId("fresh-secret");
    expect(json).toHaveBeenLastCalledWith("/api/v1/docs/webhooks", { method: "POST", body: JSON.stringify({ vault_id: "v1", source: "grafana" }) });
    expect(text(fresh)).toContain("The old secret has stopped working.");
    expect(text(screen.getByTestId("dialog-grafana"))).toContain("Set it up in Grafana OnCall");
    confirm.mockRestore();
  });

  it("says what went wrong when the list or a connect fails", async () => {
    json.mockRejectedValueOnce(new Error("HTTP 500"));
    render(<ConnectionsTab vaultId="v1" />);
    expect(await screen.findByText("HTTP 500")).toBeTruthy();
    expect(text(row("github"))).not.toContain("acme/api");
    fireEvent.click(screen.getByRole("button", { name: "Connect Grafana OnCall" }));
    json.mockRejectedValueOnce(new Error("Not your vault"));
    fireEvent.click(within(screen.getByTestId("dialog-grafana")).getByRole("button", { name: "Connect" }));
    expect(await screen.findByText("Not your vault")).toBeTruthy();
    expect(screen.queryByTestId("fresh-secret")).toBeNull();
  });

  it("drops an answer that arrives after the vault changed", async () => {
    let answer: (v: { webhooks: Connection[] }) => void = () => {};
    json.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    const { rerender } = render(<ConnectionsTab vaultId="v1" />);
    rerender(<ConnectionsTab vaultId="v2" />);
    await act(async () => answer({ webhooks: [GITHUB] }));
    await waitFor(() => expect(sources()).toEqual(["connection-github", "connection-grafana"]));
    expect(text(row("github"))).not.toContain("acme/api");
    expect(json).toHaveBeenLastCalledWith("/api/v1/docs/webhooks?vault=v2", { cache: "no-store" });
  });

  it("is not shown, nor asked for, while the runbooks flag is off, or in the shared view", async () => {
    flags = ["connections"];
    const { unmount } = render(<ConnectionsTab vaultId="v1" />);
    expect(screen.queryByRole("heading", { name: /Webhooks/ })).toBeNull();
    expect(screen.getByTestId("agent-claude")).toBeTruthy();
    unmount();
    flags = ["connections", "runbooks"];
    render(<ConnectionsTab vaultId={null} />);
    expect(screen.queryByRole("heading", { name: /Webhooks/ })).toBeNull();
    expect(json).not.toHaveBeenCalled();
  });
});
