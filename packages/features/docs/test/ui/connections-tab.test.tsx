// @vitest-environment jsdom
import "./setup";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CONNECTIONS_TAB, isSpecialTab, specialTitle } from "../../src/ui/special-tabs";

// The Connections tab: the focused vault's cards while the flag is on, a
// word instead with no vault (the shared view) or the flag off. And the ids
// that mark a tab as one of the vault's own views rather than a document.

let on = true;
vi.mock("@markbase/ui/flags", () => ({ useFlag: () => on }));
vi.mock("../../src/ui/vault-connections", () => ({
  VaultConnections: ({ vaultId }: { vaultId: string }) => <div data-testid="cards">{vaultId}</div>,
}));
const { ConnectionsTab } = await import("../../src/ui/connections-tab");

beforeEach(() => {
  on = true;
});

describe("special tabs", () => {
  it("know Connections, and nothing else", () => {
    expect(isSpecialTab(CONNECTIONS_TAB)).toBe(true);
    expect(specialTitle(CONNECTIONS_TAB)).toBe("Connections");
    expect(isSpecialTab("0b7c6f5e-2a7e-4e43-9a51-6b1c7a0e9d10")).toBe(false);
    expect(isSpecialTab(null)).toBe(false);
    expect(specialTitle("0b7c6f5e")).toBe("");
  });
});

describe("ConnectionsTab", () => {
  it("shows the vault's cards", () => {
    render(<ConnectionsTab vaultId="v1" />);
    expect(screen.getByRole("heading", { name: "Connections" })).toBeTruthy();
    expect(screen.getByTestId("cards").textContent).toBe("v1");
  });

  it("asks for a vault in the shared view", () => {
    render(<ConnectionsTab vaultId={null} />);
    expect(screen.getByText(/Pick a vault/)).toBeTruthy();
    expect(screen.queryByTestId("cards")).toBeNull();
  });

  it("shows nothing to connect while the flag is off", () => {
    on = false;
    render(<ConnectionsTab vaultId="v1" />);
    expect(screen.getByText(/aren.t available yet/)).toBeTruthy();
    expect(screen.queryByTestId("cards")).toBeNull();
  });
});
