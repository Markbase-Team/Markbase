// @vitest-environment jsdom
import "./setup";
import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeNavigation, withNavigation } from "./fakes";

// The Connections page: the vault the person is in (the URL's, the last one
// focused, or the first), its cards, and the way back to that vault's
// documents. The vault list and the cards
// are faked; what is checked is which vault is shown and remembered.

type Vaults = { vaults?: { id: string; name: string }[] };
let list: Promise<Vaults>;
let peeked: Vaults | undefined;
vi.mock("@markbase/ui/app-cache", () => ({
  cachedGet: () => list,
  peekGet: () => peeked,
}));
const stored = new Map<string, string>();
vi.mock("../../src/ui/local-store", () => ({
  readLocal: (k: string) => stored.get(k) ?? null,
  writeLocal: (k: string, v: string) => stored.set(k, v),
}));
vi.mock("../../src/ui/vault-connections", () => ({
  VaultConnections: ({ vaultId }: { vaultId: string }) => <div data-testid="cards">{vaultId}</div>,
}));

const { ConnectionsPage, pickVault } = await import("../../src/ui/connections-page");

const WORK = { id: "v1", name: "Work" };
const HOME = { id: "v2", name: "Personal" };

beforeEach(() => {
  stored.clear();
  peeked = undefined;
  list = Promise.resolve({ vaults: [WORK, HOME] });
});

describe("pickVault", () => {
  it("takes the URL's vault, then the stored one, then the first", () => {
    expect(pickVault([WORK, HOME], "v2", "v1")).toBe("v2");
    expect(pickVault([WORK, HOME], "gone", "v2")).toBe("v2");
    expect(pickVault([WORK, HOME], null, "gone")).toBe("v1");
    expect(pickVault([], null, null)).toBeNull();
  });
});

describe("ConnectionsPage", () => {
  it("shows the vault the URL names, and remembers it as the one the person is in", async () => {
    render(withNavigation(fakeNavigation("vault=v2"), <ConnectionsPage />));
    expect(screen.getByLabelText("Loading")).toBeTruthy();
    expect((await screen.findByTestId("cards")).textContent).toBe("v2");
    expect(screen.getByRole("heading", { name: "Personal connections" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Documents" }).getAttribute("href")).toBe("/documents?vault=v2");
    expect(stored.get("mb:focusedVault")).toBe("v2");
  });

  it("shows the vault last focused when the URL names none, even with the list in memory", async () => {
    stored.set("mb:focusedVault", "v2");
    peeked = { vaults: [WORK, HOME] };
    render(withNavigation(fakeNavigation(), <ConnectionsPage />));
    await waitFor(() => expect(screen.getByTestId("cards").textContent).toBe("v2"));
    // The first vault never stood in for it, on screen or in storage.
    expect(stored.get("mb:focusedVault")).toBe("v2");
  });

  it("saves nothing for a vault the URL did not name", async () => {
    render(withNavigation(fakeNavigation(), <ConnectionsPage />));
    expect((await screen.findByTestId("cards")).textContent).toBe("v1");
    expect(stored.has("mb:focusedVault")).toBe(false);
  });

  it("starts from a list already in memory, with no vault switcher of its own", () => {
    peeked = { vaults: [WORK, HOME] };
    render(withNavigation(fakeNavigation(), <ConnectionsPage />));
    expect(screen.getByTestId("cards").textContent).toBe("v1");
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("asks for a vault first when there is none, or the list does not come", async () => {
    list = Promise.resolve({});
    const { unmount } = render(withNavigation(fakeNavigation(), <ConnectionsPage />));
    expect(await screen.findByText(/Make a vault first/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Connections" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Documents" }).getAttribute("href")).toBe("/documents");
    unmount();
    list = Promise.reject(new Error("offline"));
    render(withNavigation(fakeNavigation(), <ConnectionsPage />));
    expect(await screen.findByText(/Make a vault first/)).toBeTruthy();
  });

  it("ignores a list that lands after it has gone", async () => {
    let land: (v: Vaults) => void = () => {};
    let fail: (e: Error) => void = () => {};
    list = new Promise<Vaults>((resolve) => (land = resolve));
    const first = render(withNavigation(fakeNavigation(), <ConnectionsPage />));
    first.unmount();
    await act(async () => land({ vaults: [WORK] }));
    list = new Promise<Vaults>((_, reject) => (fail = reject));
    const second = render(withNavigation(fakeNavigation(), <ConnectionsPage />));
    second.unmount();
    await act(async () => fail(new Error("late")));
    expect(screen.queryByTestId("cards")).toBeNull();
  });
});
