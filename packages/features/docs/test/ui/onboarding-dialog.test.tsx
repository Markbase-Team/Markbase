// @vitest-environment jsdom
import "./setup";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OnboardingStep } from "../../src/ui/onboarding-dialog";
import type { AgentPort } from "../../src/ui/ports";
import { MAC_DOWNLOAD_URL } from "@markbase/shared/downloads";
import { fakeDefaultOpenerPort, fakeSignIn, fakeVaultsPort, withPorts } from "./fakes";

const track = vi.fn();
vi.mock("../../src/funnels", () => ({ docsFunnel: { track: (...a: [string, string, object?]) => track(...a) } }));
const request = vi.fn();
vi.mock("@markbase/shared/api-client", () => ({ api: { request: (...a: [string, RequestInit]) => request(...a) } }));
vi.mock("../../src/ui/embed-mode", () => ({ useEmbedMode: () => false }));

const { OnboardingDialog, OPENER_FALLBACK, OPENER_WAITING } = await import("../../src/ui/onboarding-dialog");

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
    mountChoices?: { id: string; name: string }[];
  } = {}
) {
  const onNext = vi.fn();
  const onVaultCreated = vi.fn();
  const view = render(
    withPorts(
      opts.ports ?? {},
      <OnboardingDialog
        steps={steps}
        index={index}
        onNext={onNext}
        isDesktop={opts.isDesktop ?? false}
        afterFirstVault={opts.afterFirstVault ?? false}
        mountChoices={opts.mountChoices ?? [{ id: "v1", name: "Work" }]}
        onVaultCreated={onVaultCreated}
        openerStatus={opts.openerStatus}
      />
    )
  );
  return { onNext, onVaultCreated, view };
}

describe("OnboardingDialog", () => {
  it("is closed with no steps", () => {
    dialog(null);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(track).not.toHaveBeenCalled();
  });

  it("step 1 creates the first vault and moves on", async () => {
    const { onNext, onVaultCreated } = dialog(["create", "connect"]);
    expect(screen.getByText("Create your first vault")).toBeTruthy();
    expect(screen.getByText("Give it a name.")).toBeTruthy();
    request.mockResolvedValueOnce({ ok: true, json: async () => ({ vault: { id: "v1", name: "First Vault" } }) });
    fireEvent.click(screen.getByText("Create vault"));
    await waitFor(() => expect(onNext).toHaveBeenCalled());
    expect(onVaultCreated).toHaveBeenCalledWith({ id: "v1", name: "First Vault" });
  });

  it("step 1 cannot be skipped: no Not now, no Cancel, no close button, and Escape stays", () => {
    const { onNext } = dialog(["create", "connect"]);
    expect(screen.queryByText("Not now")).toBeNull();
    expect(screen.queryByText("Cancel")).toBeNull();
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.getByText("Create your first vault")).toBeTruthy();
    expect(onNext).not.toHaveBeenCalled();
    expect(track).not.toHaveBeenCalled();
  });

  it("the mount step goes on only after a mount", async () => {
    const vaults = fakeVaultsPort();
    const { onNext } = dialog(["mount", "connect"], 0, { isDesktop: true, ports: { vaults } });
    expect(screen.getByText("Keep your documents as files on this Mac")).toBeTruthy();
    expect(screen.getByText("Pick a vault and a folder. Its documents sync there as .md files.")).toBeTruthy();
    expect(screen.queryByText("Not now")).toBeNull();
    expect(screen.queryByText("Cancel")).toBeNull();
    await screen.findByText("~/Markbase/Work");
    fireEvent.click(screen.getByText("Sync to this Mac"));
    await waitFor(() => expect(onNext).toHaveBeenCalledTimes(1));
  });

  it("the mount step with every vault here already moves on at OK", () => {
    const { onNext } = dialog(["mount"], 0, { isDesktop: true, ports: { vaults: fakeVaultsPort() }, mountChoices: [] });
    fireEvent.click(screen.getByText("OK"));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("the connect step, alone: one show event, the page's address", async () => {
    const { view } = dialog(["connect"]);
    expect(screen.getByText("It edits your documents the same way, and you accept or reject.")).toBeTruthy();
    expect(await screen.findByText("Cursor")).toBeTruthy();
    // No sign-in / MCP address footer in onboarding.
    expect(screen.queryByText(/remote MCP server/)).toBeNull();
    expect(track).toHaveBeenCalledWith("connect_modal.show", "web", { trigger: "on_load" });
    view.rerender(
      withPorts(
        {},
        <OnboardingDialog steps={["connect"]} index={0} onNext={() => {}} isDesktop={false} afterFirstVault={false} mountChoices={[]} onVaultCreated={() => {}} />
      )
    );
    expect(track).toHaveBeenCalledTimes(1);
  });

  it("reports the connect step again each time it comes up, with its trigger", () => {
    const { view } = dialog(["create", "connect"], 1, { afterFirstVault: true });
    expect(track).toHaveBeenLastCalledWith("connect_modal.show", "web", { trigger: "first_vault" });
    const again = (index: number) =>
      view.rerender(
        withPorts(
          {},
          <OnboardingDialog steps={["create", "connect"]} index={index} onNext={() => {}} isDesktop={false} afterFirstVault mountChoices={[]} onVaultCreated={() => {}} />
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
        <OnboardingDialog steps={["connect"]} index={0} onNext={() => {}} isDesktop={false} afterFirstVault mountChoices={[]} onVaultCreated={() => {}} />
      )
    );
    expect(track.mock.calls.filter((c) => c[0] === "connect_modal.show")).toHaveLength(1);
  });

  it("on the website the sign-in is there, locked, with the app's download, and connecting can wait", () => {
    const { onNext } = dialog(["connect"]);
    const local = within(screen.getByTestId("local-agents"));
    expect(local.getByText("Mac app only")).toBeTruthy();
    for (const name of [/Claude/, /Codex/]) expect((local.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
    expect(local.getByRole("link", { name: "Download the Mac app" }).getAttribute("href")).toBe(MAC_DOWNLOAD_URL);
    fireEvent.click(screen.getByText("Later"));
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenLastCalledWith("connect_modal.later", "web");
  });

  it("on the Mac: a Claude that is signed in says so, and is not offered a sign-in", async () => {
    dialog(["connect"], 0, { isDesktop: true, ports: { agent: { signIn: fakeSignIn(true) } as unknown as AgentPort } });
    const claude = within(screen.getByTestId("local-agents")).getByRole("button", { name: /Claude/ });
    await within(claude).findByText("Signed in");
  });

  /** The Mac's connect step, at the sign-in's own page. */
  async function atSignIn() {
    const signIn = fakeSignIn();
    const openExternal = vi.fn();
    const { onNext } = dialog(["connect"], 0, {
      isDesktop: true,
      ports: { agent: { signIn } as unknown as AgentPort, links: { openExternal, siteOrigin: async () => "https://team.example.com/" } },
    });
    fireEvent.click(within(screen.getByTestId("local-agents")).getByRole("button", { name: /Claude/ }));
    expect(await screen.findByText("Sign in to Claude")).toBeTruthy();
    return { signIn, openExternal, onNext };
  }

  it("on the Mac: the browser signs in to Claude and this goes on by itself, no code asked; Codex is coming soon", async () => {
    dialog(["connect"], 0, { isDesktop: true, ports: { agent: { signIn: fakeSignIn() } as unknown as AgentPort } });
    const local = within(screen.getByTestId("local-agents"));
    expect(local.queryByText("Mac app only")).toBeNull();
    expect((local.getByRole("button", { name: /Codex/ }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();

    const { signIn, openExternal, onNext } = await atSignIn();
    expect(screen.queryByText("Do this with your own agent")).toBeNull();
    fireEvent.click(screen.getByText("Claude plan"));
    expect(signIn.start).toHaveBeenCalledWith("subscription");
    act(() => {
      signIn.emit({ type: "url", url: "https://claude.example/code" });
      signIn.emit({ type: "needs-code" });
    });
    expect(screen.getByText("Finish in your browser")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(openExternal).not.toHaveBeenCalled();
    act(() => signIn.emit({ type: "done", ok: true }));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("takes a code from a browser that did not come back, and says when it is the wrong one", async () => {
    const { signIn, openExternal, onNext } = await atSignIn();
    fireEvent.click(screen.getByText("Anthropic Console"));
    expect(signIn.start).toHaveBeenLastCalledWith("console");
    act(() => signIn.emit({ type: "url", url: "https://claude.example/code" }));
    fireEvent.click(screen.getByText("Use a code instead"));
    expect(openExternal).toHaveBeenCalledWith("https://claude.example/code");
    const field = () => screen.getByLabelText("Code from your browser") as HTMLInputElement;
    fireEvent.change(field(), { target: { value: "old#1" } });
    fireEvent.click(screen.getByText("Finish"));
    expect(signIn.submitCode).toHaveBeenCalledWith("old#1");
    act(() => signIn.emit({ type: "bad-code", error: "That code is from an earlier sign-in page." }));
    expect(screen.getByRole("alert").textContent).toContain("earlier sign-in page");
    // Still the same sign-in, with the field empty for the right code.
    expect(field().value).toBe("");
    expect(field().disabled).toBe(false);
    // One that ends it says why, where they can start again.
    act(() => signIn.emit({ type: "done", ok: false, error: "Claude did not accept that code." }));
    expect(screen.getByRole("alert").textContent).toBe("Claude did not accept that code.");
    fireEvent.click(screen.getByText("Claude plan"));
    expect(screen.queryByRole("alert")).toBeNull();
    // Starting again cancels the one before, which is not a failure.
    fireEvent.click(screen.getByText("Open the page again"));
    act(() => signIn.emit({ type: "done", ok: false, error: "canceled" }));
    expect(screen.getByText("Finish in your browser")).toBeTruthy();
    fireEvent.click(screen.getByText("Back"));
    expect(signIn.cancel).toHaveBeenCalled();
    fireEvent.click(screen.getByText("Back"));
    expect(screen.getByText("Do this with your own agent")).toBeTruthy();
    expect(onNext).not.toHaveBeenCalled();
  });

  it("goes straight on when this Mac is signed in already", async () => {
    const { onNext } = dialog(["connect"], 0, { isDesktop: true, ports: { agent: { signIn: fakeSignIn(true) } as unknown as AgentPort } });
    fireEvent.click(within(screen.getByTestId("local-agents")).getByRole("button", { name: /Claude/ }));
    await waitFor(() => expect(onNext).toHaveBeenCalledTimes(1));
  });

  it("the connect step has no X: Continue comes once an agent is pressed", async () => {
    const openExternal = vi.fn();
    const { onNext } = dialog(["connect", "opener"], 0, {
      isDesktop: true,
      ports: { links: { openExternal, siteOrigin: async () => "https://team.example.com/" }, defaultOpener: fakeDefaultOpenerPort() },
    });
    expect(screen.queryByText("Not now")).toBeNull();
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    expect(screen.queryByText("Continue")).toBeNull();
    fireEvent.click(await screen.findByText("Cursor"));
    fireEvent.click(screen.getByText("Continue"));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("on desktop: the instance's address, every agent, and app links handed to the app", async () => {
    const openExternal = vi.fn();
    dialog(["connect"], 0, {
      isDesktop: true,
      ports: { links: { openExternal, siteOrigin: async () => "https://team.example.com/" } },
    });
    fireEvent.click(await screen.findByText("Cursor"));
    fireEvent.click(screen.getByRole("button", { name: "Open in Cursor" }));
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

  it("the opener step: Set as default asks the Mac and goes on", async () => {
    const defaultOpener = fakeDefaultOpenerPort();
    const { onNext } = dialog(["create", "opener", "tour", "dream", "agents", "connect"], 1, { isDesktop: true, ports: { defaultOpener } });
    expect(screen.getByText("Open markdown files with Markbase")).toBeTruthy();
    expect(screen.getByText(/Make Markbase the default app for \.md files on this Mac/)).toBeTruthy();
    fireEvent.click(screen.getByText("Set as default"));
    await waitFor(() => expect(onNext).toHaveBeenCalledTimes(1));
    expect(defaultOpener.accept).toHaveBeenCalledTimes(1);
  });

  it("Not now goes on without asking the Mac, and is an answer", () => {
    const defaultOpener = fakeDefaultOpenerPort();
    const { onNext } = dialog(["opener"], 0, { isDesktop: true, ports: { defaultOpener } });
    fireEvent.click(screen.getByText("Not now"));
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(defaultOpener.markAnswered).toHaveBeenCalledTimes(1);
    expect(defaultOpener.accept).not.toHaveBeenCalled();
  });

  it("while macOS asks, says so and can be left; its answer then moves nothing", async () => {
    let answer: (ok: boolean) => void = () => {};
    const defaultOpener = fakeDefaultOpenerPort({ accept: vi.fn(() => new Promise<boolean>((r) => (answer = r))) });
    const { onNext } = dialog(["opener"], 0, { isDesktop: true, ports: { defaultOpener } });
    fireEvent.click(screen.getByText("Set as default"));
    expect(await screen.findByText(OPENER_WAITING)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByText("Not now"));
    expect(onNext).toHaveBeenCalledTimes(1);
    await act(async () => answer(true));
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(defaultOpener.markAnswered).toHaveBeenCalledTimes(1);
  });

  it("a Mac that refuses is said in words, with the Finder route, then Continue", async () => {
    const defaultOpener = fakeDefaultOpenerPort({ accept: vi.fn(async () => false) });
    const { onNext } = dialog(["opener"], 0, { isDesktop: true, ports: { defaultOpener } });
    fireEvent.click(screen.getByText("Set as default"));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText(OPENER_FALLBACK)).toBeTruthy();
    expect(screen.queryByText("Set as default")).toBeNull();
    expect(onNext).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Continue"));
    expect(onNext).toHaveBeenCalledTimes(1);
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
