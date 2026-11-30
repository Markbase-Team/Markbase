// @vitest-environment jsdom
import "./setup";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OnboardingStep } from "../../src/ui/onboarding-dialog";
import { fakeDefaultOpenerPort, fakeVaultsPort, withPorts } from "./fakes";

const track = vi.fn();
vi.mock("../../src/funnels", () => ({ docsFunnel: { track: (...a: [string, string, object?]) => track(...a) } }));
const request = vi.fn();
vi.mock("@markbase/shared/api-client", () => ({ api: { request: (...a: [string, RequestInit]) => request(...a) } }));
vi.mock("../../src/ui/embed-mode", () => ({ useEmbedMode: () => false }));

const { OnboardingDialog, OPENER_FALLBACK } = await import("../../src/ui/onboarding-dialog");

beforeEach(() => {
  track.mockReset();
  request.mockReset();
});

function dialog(
  steps: OnboardingStep[] | null,
  index = 0,
  opts: {
    isDesktop?: boolean;
    afterFirstVault?: boolean;
    ports?: Parameters<typeof withPorts>[0];
    openerStatus?: "ask" | "already";
  } = {}
) {
  const onNext = vi.fn();
  const onClose = vi.fn();
  const onVaultCreated = vi.fn();
  const view = render(
    withPorts(
      opts.ports ?? {},
      <OnboardingDialog
        steps={steps}
        index={index}
        onNext={onNext}
        onClose={onClose}
        isDesktop={opts.isDesktop ?? false}
        afterFirstVault={opts.afterFirstVault ?? false}
        mountChoices={[{ id: "v1", name: "Work" }]}
        onVaultCreated={onVaultCreated}
        openerStatus={opts.openerStatus}
      />
    )
  );
  return { onNext, onClose, onVaultCreated, view };
}

describe("OnboardingDialog", () => {
  it("is closed with no steps", () => {
    dialog(null);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(track).not.toHaveBeenCalled();
  });

  it("step 1 creates the first vault and moves on", async () => {
    const { onNext, onVaultCreated } = dialog(["create", "connect"]);
    expect(screen.getByText("Step 1 of 2")).toBeTruthy();
    expect(screen.getByText("Create your first vault")).toBeTruthy();
    expect(screen.getByText("Give it a name.")).toBeTruthy();
    request.mockResolvedValueOnce({ ok: true, json: async () => ({ vault: { id: "v1", name: "First Vault" } }) });
    fireEvent.click(screen.getByText("Create vault"));
    await waitFor(() => expect(onNext).toHaveBeenCalled());
    expect(onVaultCreated).toHaveBeenCalledWith({ id: "v1", name: "First Vault" });
  });

  it("step 1 'Not now' and the close button end onboarding without a connect event", () => {
    const { onClose } = dialog(["create", "connect"]);
    fireEvent.click(screen.getByText("Not now"));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(track).not.toHaveBeenCalled();
  });

  it("the mount step goes on after a mount or a 'Not now'", async () => {
    const vaults = fakeVaultsPort();
    const { onNext } = dialog(["mount", "connect"], 0, { isDesktop: true, ports: { vaults } });
    expect(screen.getByText("Keep your documents as files on this Mac")).toBeTruthy();
    expect(screen.getByText("Pick a vault and a folder. Its documents sync there as .md files.")).toBeTruthy();
    fireEvent.click(screen.getByText("Not now"));
    expect(onNext).toHaveBeenCalledTimes(1);
    await screen.findByText("~/Markbase/Work");
    fireEvent.click(screen.getByText("Sync to this Mac"));
    await waitFor(() => expect(onNext).toHaveBeenCalledTimes(2));
  });

  it("the connect step, alone: no step number, one show event, the page's address", async () => {
    const { view } = dialog(["connect"]);
    expect(screen.queryByText(/Step \d/)).toBeNull();
    expect(screen.getByText("Let your agent read and edit your documents.")).toBeTruthy();
    expect(await screen.findByText("Cursor")).toBeTruthy();
    // No sign-in / MCP address footer in onboarding.
    expect(screen.queryByText(/remote MCP server/)).toBeNull();
    expect(track).toHaveBeenCalledWith("connect_modal.show", "web", { trigger: "on_load" });
    view.rerender(
      withPorts(
        {},
        <OnboardingDialog steps={["connect"]} index={0} onNext={() => {}} onClose={() => {}} isDesktop={false} afterFirstVault={false} mountChoices={[]} onVaultCreated={() => {}} />
      )
    );
    expect(track).toHaveBeenCalledTimes(1);
  });

  it("reports the connect step again each time it comes up, with its trigger", () => {
    const { view } = dialog(["create", "connect"], 1, { afterFirstVault: true });
    expect(screen.getByText("Step 2 of 2")).toBeTruthy();
    expect(track).toHaveBeenLastCalledWith("connect_modal.show", "web", { trigger: "first_vault" });
    const again = (index: number) =>
      view.rerender(
        withPorts(
          {},
          <OnboardingDialog steps={["create", "connect"]} index={index} onNext={() => {}} onClose={() => {}} isDesktop={false} afterFirstVault mountChoices={[]} onVaultCreated={() => {}} />
        )
      );
    again(0);
    again(1);
    expect(track.mock.calls.filter((c) => c[0] === "connect_modal.show")).toHaveLength(2);
  });

  it("does not report the connect step twice when it re-renders with other props", () => {
    const { view } = dialog(["connect"]);
    view.rerender(
      withPorts(
        {},
        <OnboardingDialog steps={["connect"]} index={0} onNext={() => {}} onClose={() => {}} isDesktop={false} afterFirstVault mountChoices={[]} onVaultCreated={() => {}} />
      )
    );
    expect(track.mock.calls.filter((c) => c[0] === "connect_modal.show")).toHaveLength(1);
  });

  it("closing the connect step reports how", () => {
    const { onClose } = dialog(["connect"]);
    fireEvent.click(screen.getByText("Not now"));
    expect(track).toHaveBeenCalledWith("connect_modal.dismiss", "web", { via: "not_now" });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(track).toHaveBeenCalledWith("connect_modal.dismiss", "web", { via: "closed" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("on desktop: the instance's address, every agent, and app links handed to the app", async () => {
    const openExternal = vi.fn();
    dialog(["connect"], 0, {
      isDesktop: true,
      ports: { links: { openExternal, siteOrigin: async () => "https://team.example.com/" } },
    });
    fireEvent.click(await screen.findByText("Cursor"));
    expect(openExternal).toHaveBeenCalledWith(expect.stringMatching(/^cursor:\/\/anysphere\.cursor-deeplink\/mcp\/install\?/));
    const config = new URL(String(openExternal.mock.calls[0][0])).searchParams.get("config") ?? "";
    expect(atob(config)).toContain("https://team.example.com/mcp");
    expect(screen.getByText("VS Code")).toBeTruthy();
    expect(track).toHaveBeenCalledWith("connect_modal.show", "desktop", { trigger: "on_load" });
    expect(track).toHaveBeenCalledWith("connect_modal.click", "desktop", { agent: "cursor" });
  });

  it("shows no agents while the address is unknown, and keeps quiet after closing", async () => {
    let answer: (o: string) => void = () => {};
    const { view } = dialog(["connect"], 0, {
      isDesktop: true,
      ports: { links: { openExternal: () => {}, siteOrigin: () => Promise.reject(new Error("no bridge")) } },
    });
    await waitFor(() => expect(screen.queryByText("Cursor")).toBeNull());
    view.unmount();
    dialog(["connect"], 0, {
      isDesktop: true,
      ports: { links: { openExternal: () => {}, siteOrigin: () => new Promise((r) => (answer = r)) } },
    }).view.unmount();
    answer("https://late.example.com");
    await Promise.resolve();
    expect(screen.queryByText("Cursor")).toBeNull();
  });

  it("a page that cannot hand links over follows the agent's link itself", async () => {
    dialog(["connect"]);
    fireEvent.click(await screen.findByText("Cursor"));
    expect(track).toHaveBeenCalledWith("connect_modal.click", "web", { agent: "cursor" });
  });

  it("the connect step's Not now moves on when the opener step follows; the X still ends it", () => {
    const { onNext, onClose } = dialog(["connect", "opener"], 0, { isDesktop: true, ports: { defaultOpener: fakeDefaultOpenerPort() } });
    fireEvent.click(screen.getByText("Not now"));
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith("connect_modal.dismiss", "desktop", { via: "not_now" });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("the opener step, third of three: Set as default asks the Mac and goes on", async () => {
    const defaultOpener = fakeDefaultOpenerPort();
    const { onNext, onClose } = dialog(["create", "connect", "opener"], 2, { isDesktop: true, ports: { defaultOpener } });
    expect(screen.getByText("Step 3 of 3")).toBeTruthy();
    expect(screen.getByText("Open markdown files with Markbase")).toBeTruthy();
    expect(screen.getByText(/Make Markbase the default app for \.md files on this Mac/)).toBeTruthy();
    fireEvent.click(screen.getByText("Set as default"));
    await waitFor(() => expect(onNext).toHaveBeenCalledTimes(1));
    expect(defaultOpener.accept).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("the opener step's Not now closes, and a Mac that refuses is said in words", async () => {
    const defaultOpener = fakeDefaultOpenerPort({ accept: vi.fn(async () => false) });
    const { onNext, onClose } = dialog(["opener"], 0, { isDesktop: true, ports: { defaultOpener } });
    fireEvent.click(screen.getByText("Set as default"));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText(OPENER_FALLBACK)).toBeTruthy();
    expect(onNext).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Not now"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("the opener step treats a bridge that throws as a refusal, and does nothing without one", async () => {
    const defaultOpener = fakeDefaultOpenerPort({ accept: vi.fn(async () => Promise.reject(new Error("ipc"))) });
    const { onNext, view } = dialog(["opener"], 0, { isDesktop: true, ports: { defaultOpener } });
    fireEvent.click(screen.getByText("Set as default"));
    expect(await screen.findByText(OPENER_FALLBACK)).toBeTruthy();
    view.unmount();
    const none = dialog(["opener"], 0, { isDesktop: true });
    fireEvent.click(screen.getByText("Set as default"));
    await waitFor(() => expect(none.onNext).not.toHaveBeenCalled());
    expect(onNext).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("the opener step on a Mac where it is so already only says so", () => {
    const defaultOpener = fakeDefaultOpenerPort();
    const { onNext } = dialog(["opener"], 0, { isDesktop: true, ports: { defaultOpener }, openerStatus: "already" });
    expect(screen.getByText("Markdown files open in Markbase")).toBeTruthy();
    expect(screen.getByText(/Double-click a \.md file in Finder and it opens here/)).toBeTruthy();
    expect(screen.queryByText("Set as default")).toBeNull();
    fireEvent.click(screen.getByText("Done"));
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(defaultOpener.accept).not.toHaveBeenCalled();
  });
});
