// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PromptProvider } from "@markbase/ui/prompt-dialog";
import { describe, expect, it, vi } from "vitest";
import { invalidateCache } from "@markbase/ui/app-cache";
import { VaultSwitcher } from "../../src/ui/vault-switcher";
import { fakeNavigation, fakeVaultsPort, withNavigation, withPorts } from "./fakes";

// The switcher's "Mount to local folder" opens the in-window vault picker for
// that vault — no native dialog — and the row turns local once it is mounted.

/** Whether this instance has a dream. */
let dreams = false;
let flags: string[] = [];
vi.mock("@markbase/ui/flags", () => ({ useFlag: (name: string) => flags.includes(name) }));
vi.mock("@markbase/shared/api-client", () => ({ api: { request: vi.fn(async () => Response.json({ available: dreams, state: "never" })), json: vi.fn(async (path: string) => (/\/dream(\?|$)/.test(path) ? { available: dreams, state: "never" } : path.endsWith("/trash") ? { docs: [], more: false } : { webhooks: [] })) } }));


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
        onFilesChanged={() => {}}
        onTeamChanged={() => {}}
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

describe("VaultSwitcher's Trash", () => {
  it("opens the vault's trash", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(withNavigation(fakeNavigation(), switcher()));
    await openSettings();
    fireEvent.click(screen.getByText("Trash"));
    await act(async () => {
      vi.runAllTimers();
    });
    fireEvent.keyDown(screen.getByTestId("trash-dialog"), { key: "Escape" });
    expect(screen.queryByTestId("trash-dialog")).toBeNull();
    vi.useRealTimers();
  });
});

describe("VaultSwitcher's Webhooks", () => {
  it("is not in the menu while its flag is off", async () => {
    render(withNavigation(fakeNavigation(), switcher()));
    await openSettings();
    expect(screen.queryByText("Webhooks")).toBeNull();
    expect(screen.queryByText("Connections")).toBeNull();
  });

  it("takes the vault to its Webhooks page", async () => {
    flags = ["runbooks"];
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const nav = fakeNavigation();
    render(withNavigation(nav, switcher()));
    await openSettings();
    fireEvent.click(screen.getByText("Webhooks"));
    await act(async () => {
      vi.runAllTimers();
    });
    expect(nav.push).toHaveBeenCalledWith("/webhooks?vault=v1");
    flags = [];
    vi.useRealTimers();
  });
});

describe("VaultSwitcher's Dream", () => {
  it("is not in the menu where there is no dream", async () => {
    render(withNavigation(fakeNavigation(), switcher()));
    await openSettings();
    await act(async () => {});
    expect(screen.queryByText("Dream")).toBeNull();
  });

  it("opens the vault's Dream window", async () => {
    dreams = true;
    invalidateCache();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(withNavigation(fakeNavigation(), switcher()));
    await openSettings();
    fireEvent.click(await screen.findByText("Dream"));
    await act(async () => {
      vi.runAllTimers();
    });
    expect(await screen.findByText("Not yet")).toBeTruthy();
    vi.useRealTimers();
    dreams = false;
    invalidateCache();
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
      withNavigation(fakeNavigation(), withPorts(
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
            onFilesChanged={() => {}}
            onTeamChanged={() => {}}
          />
        </PromptProvider>
      ))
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
      withNavigation(fakeNavigation(), withPorts(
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
            onFilesChanged={() => {}}
            onTeamChanged={() => {}}
          />
        </PromptProvider>
      ))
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
