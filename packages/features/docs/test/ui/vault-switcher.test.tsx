// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PromptProvider } from "@markbase/ui/prompt-dialog";
import { describe, expect, it, vi } from "vitest";
import { VaultSwitcher } from "../../src/ui/vault-switcher";
import { fakeNavigation, fakeVaultsPort, withNavigation, withPorts } from "./fakes";

// The switcher's "Mount to local folder" opens the in-window vault picker for
// that vault — no native dialog — and the row turns local once it is mounted.

vi.mock("@markbase/shared/api-client", () => ({ api: { request: vi.fn(), json: vi.fn(async () => ({ webhooks: [] })) } }));

let connectionsOn = false;
vi.mock("@markbase/ui/flags", () => ({ useFlag: (name: string) => name === "connections" && connectionsOn }));

function switcher() {
  return (
    <PromptProvider>
      <VaultSwitcher
        vaults={[{ id: "v1", name: "Work" }]}
        focusedVaultId="v1"
        onFocus={() => {}}
        onNewVault={() => {}}
        onRenamed={() => {}}
        onDeleted={() => {}}
        onUnmounted={() => {}}
      />
    </PromptProvider>
  );
}

async function openSettings() {
  await act(async () => {});
  const trigger = screen.getAllByRole("button")[0];
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "Enter" });
  const settings = await screen.findByLabelText("Work settings");
  settings.focus();
  fireEvent.keyDown(settings, { key: "ArrowRight" });
  await screen.findByText("Rename");
}

describe("VaultSwitcher's Connections", () => {
  it("takes the vault to its Connections page while the flag is on", async () => {
    connectionsOn = true;
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const nav = fakeNavigation();
    render(withNavigation(nav, switcher()));
    await openSettings();
    fireEvent.click(screen.getByText("Connections"));
    await act(async () => {
      vi.runAllTimers();
    });
    expect(nav.push).toHaveBeenCalledWith("/connections?vault=v1");
    vi.useRealTimers();
  });

  it("offers no Connections while the flag is off", async () => {
    connectionsOn = false;
    render(switcher());
    await openSettings();
    expect(screen.queryByText("Connections")).toBeNull();
  });
});

describe("VaultSwitcher's Mount", () => {
  it("opens the vault picker for the vault, and refreshes the rows after a mount", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const mounted = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValue([{ vaultId: "v1", name: "Work", dir: "/Users/me/Markbase/Work" }]);
    const vaults = fakeVaultsPort({ mounted });
    render(
      withPorts(
        { vaults },
        <PromptProvider>
          <VaultSwitcher
            vaults={[{ id: "v1", name: "Work" }]}
            focusedVaultId="v1"
            onFocus={() => {}}
            onNewVault={() => {}}
            onRenamed={() => {}}
            onDeleted={() => {}}
            onUnmounted={() => {}}
          />
        </PromptProvider>
      )
    );
    await act(async () => {});

    // Open the menu, then the vault's settings submenu, from the keyboard.
    const trigger = screen.getAllByRole("button")[0];
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "Enter" });
    const settings = await screen.findByLabelText("Work settings");
    settings.focus();
    fireEvent.keyDown(settings, { key: "ArrowRight" });
    fireEvent.click(await screen.findByText("Mount to local folder"));
    await act(async () => {
      vi.runAllTimers();
    });

    expect(await screen.findByText("Keep “Work” as files on this Mac")).toBeTruthy();
    expect(await screen.findByText("~/Markbase/Work")).toBeTruthy();
    fireEvent.click(screen.getByText("Sync to this Mac"));
    await waitFor(() => expect(vaults.mount).toHaveBeenCalledWith("v1", "Work", true, "/Users/me/Markbase/Work", false));
    await waitFor(() => expect(mounted).toHaveBeenCalledTimes(2));
    expect(screen.queryByText("Keep “Work” as files on this Mac")).toBeNull();
    vi.useRealTimers();
  });

  it("closes the picker on Cancel", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const vaults = fakeVaultsPort();
    render(
      withPorts(
        { vaults },
        <PromptProvider>
          <VaultSwitcher
            vaults={[{ id: "v1", name: "Work" }]}
            focusedVaultId="v1"
            onFocus={() => {}}
            onNewVault={() => {}}
            onRenamed={() => {}}
            onDeleted={() => {}}
            onUnmounted={() => {}}
          />
        </PromptProvider>
      )
    );
    await act(async () => {});
    const trigger = screen.getAllByRole("button")[0];
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "Enter" });
    const settings = await screen.findByLabelText("Work settings");
    settings.focus();
    fireEvent.keyDown(settings, { key: "ArrowRight" });
    fireEvent.click(await screen.findByText("Mount to local folder"));
    await act(async () => {
      vi.runAllTimers();
    });
    fireEvent.click(await screen.findByText("Cancel"));
    await waitFor(() => expect(screen.queryByText("Keep “Work” as files on this Mac")).toBeNull());
    expect(vaults.mount).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});
