// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PromptProvider } from "@markbase/ui/prompt-dialog";
import { describe, expect, it, vi } from "vitest";
import { VaultSwitcher } from "../../src/ui/vault-switcher";
import { fakeVaultsPort, withPorts } from "./fakes";

// The switcher's "Mount to local folder" opens the in-window vault picker for
// that vault — no native dialog — and the row turns local once it is mounted.

vi.mock("@markbase/shared/api-client", () => ({ api: { request: vi.fn(), json: vi.fn(async () => ({ webhooks: [] })) } }));

describe("VaultSwitcher's Connections", () => {
  it("opens the vault's Connections dialog from its settings", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(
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
    await act(async () => {});
    const trigger = screen.getAllByRole("button")[0];
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "Enter" });
    const settings = await screen.findByLabelText("Work settings");
    settings.focus();
    fireEvent.keyDown(settings, { key: "ArrowRight" });
    fireEvent.click(await screen.findByText("Connections"));
    await act(async () => {
      vi.runAllTimers();
    });
    expect(await screen.findByText(/Tell “Work” what happens in your tools/)).toBeTruthy();
    expect(await screen.findByTestId("connection-github")).toBeTruthy();
    vi.useRealTimers();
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
