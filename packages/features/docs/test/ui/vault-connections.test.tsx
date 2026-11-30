// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Connection, FreshSecret } from "../../src/ui/use-vault-connections";

// The Connections section of a vault's settings: a card per tool, Connect
// making the webhook and showing its URL and secret once with the tool's
// steps, a connected card showing the URL, the last delivery and Rotate
// secret, and every value with a copy button. The API is a mock; what is
// under test is what the cards ask for and what they show.

const json = vi.fn<(path: string, init?: RequestInit) => Promise<Connection[] | FreshSecret | { webhooks: Connection[] }>>();
vi.mock("@markbase/shared/api-client", () => ({ api: { json: (path: string, init?: RequestInit) => json(path, init) } }));
const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock("sonner", () => ({ toast: { success: (m: string) => toastSuccess(m), error: (m: string) => toastError(m) } }));

const { VaultConnections, VaultConnectionsDialog } = await import("../../src/ui/vault-connections");

const GITHUB: Connection = { id: "w1", source: "github", vault_id: "v1", repository: "acme/api", url: "https://markbase.so/api/v1/webhooks/github/w1", created_at: "2026-11-30T00:00:00Z", last_received_at: null };
const GRAFANA: Connection = { ...GITHUB, id: "w2", source: "grafana", repository: null, url: "https://markbase.so/api/v1/webhooks/grafana/w2", last_received_at: new Date(Date.now() - 5 * 60_000).toISOString() };
const made = (c: Connection, over: Partial<FreshSecret> = {}): FreshSecret => ({ ...c, secret: "mbw_s3cret", created: true, how: `In ${c.source}, paste the URL and the secret.`, ...over });

let listed: Connection[];
let writeText: ReturnType<typeof vi.fn>;

beforeEach(() => {
  listed = [];
  json.mockReset().mockImplementation(async (path, init) => {
    if (!init?.method) return { webhooks: listed };
    const body = JSON.parse(String(init.body)) as { source: "github" | "grafana"; repository?: string };
    const base = body.source === "github" ? { ...GITHUB, repository: body.repository ?? null } : GRAFANA;
    return made(base, { created: !listed.some((c) => c.source === body.source) });
  });
  toastSuccess.mockReset();
  toastError.mockReset();
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});

const card = (source: string) => screen.getByTestId(`connection-${source}`);
const text = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();

describe("VaultConnections", () => {
  it("asks for the vault's webhooks and shows both tools unconnected, GitHub asking for its repository", async () => {
    render(<VaultConnections vaultId="v1" />);
    expect(text(card("github"))).toContain("Checking…");
    await waitFor(() => expect(text(card("github"))).toContain("Not connected"));
    expect(json).toHaveBeenCalledWith("/api/v1/docs/webhooks?vault=v1", { cache: "no-store" });
    expect(text(card("grafana"))).toContain("Not connected");
    expect(within(card("github")).getByPlaceholderText("owner/name")).not.toBeNull();
    expect(within(card("grafana")).queryByPlaceholderText("owner/name")).toBeNull();
    // Connect waits for the repository on GitHub; Grafana needs nothing.
    expect((within(card("github")).getByRole("button", { name: /Connect/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(card("grafana")).getByRole("button", { name: /Connect/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("connects GitHub with the repository, then shows the URL and the secret once with GitHub's steps", async () => {
    render(<VaultConnections vaultId="v1" />);
    await waitFor(() => expect(text(card("github"))).toContain("Not connected"));
    fireEvent.change(within(card("github")).getByPlaceholderText("owner/name"), { target: { value: " acme/api " } });
    fireEvent.click(within(card("github")).getByRole("button", { name: /Connect/ }));
    await waitFor(() => expect(text(card("github"))).toContain("Connected"));
    expect(json).toHaveBeenLastCalledWith("/api/v1/docs/webhooks", { method: "POST", body: JSON.stringify({ vault_id: "v1", source: "github", repository: "acme/api" }) });
    const fresh = within(card("github")).getByTestId("fresh-secret");
    expect(text(fresh)).toContain("Set it up in GitHub");
    expect(text(fresh)).toContain("In github, paste the URL and the secret.");
    expect(text(fresh)).toContain("Shown once.");
    expect(text(fresh)).not.toContain("old secret");
    expect(within(fresh).getByTestId("secret").textContent).toBe("mbw_s3cret");
    expect(text(card("github"))).toContain("acme/api");
    expect(text(card("github"))).toContain("never");
    // Grafana is untouched by GitHub's connect.
    expect(text(card("grafana"))).toContain("Not connected");
    expect(within(card("grafana")).queryByTestId("fresh-secret")).toBeNull();
  });

  it("shows a connected tool's URL, repository and last delivery, and rotates its secret only after the warning is accepted", async () => {
    listed = [GITHUB, GRAFANA];
    render(<VaultConnections vaultId="v1" />);
    await waitFor(() => expect(text(card("grafana"))).toContain("Connected"));
    expect(text(card("grafana"))).toContain("5 minutes ago");
    expect(text(card("github"))).toContain("never");
    expect(text(card("github"))).toContain("acme/api");
    expect(within(card("grafana")).getByText(GRAFANA.url)).not.toBeNull();
    expect(within(card("grafana")).queryByPlaceholderText("owner/name")).toBeNull();

    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(within(card("grafana")).getByRole("button", { name: /Rotate secret/ }));
    expect(confirm.mock.calls[0][0]).toContain("old secret stops working");
    expect(json).toHaveBeenCalledTimes(1);

    confirm.mockReturnValue(true);
    fireEvent.click(within(card("grafana")).getByRole("button", { name: /Rotate secret/ }));
    await waitFor(() => expect(within(card("grafana")).getByTestId("fresh-secret")).not.toBeNull());
    expect(json).toHaveBeenLastCalledWith("/api/v1/docs/webhooks", { method: "POST", body: JSON.stringify({ vault_id: "v1", source: "grafana" }) });
    expect(text(within(card("grafana")).getByTestId("fresh-secret"))).toContain("The old secret has stopped working.");
    expect(text(within(card("grafana")).getByTestId("fresh-secret"))).toContain("Set it up in Grafana OnCall");
    confirm.mockRestore();
  });

  it("copies the URL and the secret, and says when the clipboard refuses", async () => {
    listed = [GITHUB];
    render(<VaultConnections vaultId="v1" />);
    await waitFor(() => expect(text(card("github"))).toContain("Connected"));
    fireEvent.click(within(card("github")).getByRole("button", { name: "Copy the GitHub URL" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(GITHUB.url));
    expect(toastSuccess).toHaveBeenCalledWith("Copied");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(within(card("github")).getByRole("button", { name: /Rotate secret/ }));
    const fresh = await within(card("github")).findByTestId("fresh-secret");
    writeText.mockRejectedValueOnce(new Error("denied"));
    fireEvent.click(within(fresh).getByRole("button", { name: "Copy the GitHub secret" }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Couldn't copy"));
    expect(writeText).toHaveBeenLastCalledWith("mbw_s3cret");
    confirm.mockRestore();
  });

  it("says what went wrong when the list or a connect fails, and does not pretend to be connected", async () => {
    json.mockRejectedValueOnce(new Error("HTTP 500"));
    render(<VaultConnections vaultId="v1" />);
    expect(await screen.findByText("HTTP 500")).not.toBeNull();
    expect(text(card("github"))).toContain("Not connected");
    json.mockRejectedValueOnce(new Error("Not your vault"));
    fireEvent.click(within(card("grafana")).getByRole("button", { name: /Connect/ }));
    expect(await screen.findByText("Not your vault")).not.toBeNull();
    expect(text(card("grafana"))).toContain("Not connected");
    json.mockRejectedValueOnce({});
    fireEvent.click(within(card("grafana")).getByRole("button", { name: /Connect/ }));
    expect(await screen.findByText("Couldn't make the webhook.")).not.toBeNull();
    json.mockRejectedValueOnce(new Error(""));
    fireEvent.click(within(card("grafana")).getByRole("button", { name: /Connect/ }));
    await waitFor(() => expect(json).toHaveBeenCalledTimes(4));
    expect(screen.getByText("Couldn't make the webhook.")).not.toBeNull();
  });

  it("drops an answer that arrives after the vault changed", async () => {
    let answer: (v: { webhooks: Connection[] }) => void = () => {};
    json.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    const { rerender } = render(<VaultConnections vaultId="v1" />);
    rerender(<VaultConnections vaultId="v2" />);
    await act(async () => answer({ webhooks: [GITHUB] }));
    await waitFor(() => expect(text(card("github"))).toContain("Not connected"));
    expect(json).toHaveBeenLastCalledWith("/api/v1/docs/webhooks?vault=v2", { cache: "no-store" });
  });
});

describe("VaultConnectionsDialog", () => {
  it("names the vault and holds the cards while open, and nothing when closed", async () => {
    const onOpenChange = vi.fn();
    const { rerender } = render(<VaultConnectionsDialog vault={{ id: "v1", name: "Work" }} open onOpenChange={onOpenChange} />);
    expect(await screen.findByText(/Tell “Work” what happens/)).not.toBeNull();
    expect(screen.getByTestId("vault-connections")).not.toBeNull();
    rerender(<VaultConnectionsDialog vault={null} open={false} onOpenChange={onOpenChange} />);
    expect(screen.queryByTestId("vault-connections")).toBeNull();
    rerender(<VaultConnectionsDialog vault={null} open onOpenChange={onOpenChange} />);
    expect(screen.queryByTestId("vault-connections")).toBeNull();
  });
});
