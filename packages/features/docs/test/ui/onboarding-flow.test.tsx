// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DefaultOpenerPort, VaultsPort } from "../../src/ui/ports";
import type { VaultMeta } from "../../src/ui/new-vault-modal";
import { fakeDefaultOpenerPort, fakeVaultsPort, withPorts } from "./fakes";

const json = vi.fn();
const request = vi.fn();
vi.mock("@markbase/shared/api-client", () => ({
  api: {
    json: (...a: [string, RequestInit?]) => json(...a),
    request: (...a: [string, RequestInit]) => request(...a),
  },
}));
vi.mock("../../src/funnels", () => ({ docsFunnel: { track: () => {} } }));
vi.mock("../../src/ui/embed-mode", () => ({ useEmbedMode: () => false }));

const { planOnboarding, resetOnboardingForTests, useOnboardingFlow } = await import("../../src/ui/onboarding-flow");
const { SHARED_SCOPE } = await import("../../src/ui/scope");

/** The profile says whether the connect step was seen; POSTs succeed. */
function profile(seen: boolean | "fail") {
  json.mockImplementation(async (path: string) => {
    if (path === "/api/v1/me/profile") {
      if (seen === "fail") throw new Error("offline");
      return { connect_modal_seen: seen };
    }
    return {};
  });
}

function Harness(props: {
  vaultsPort: VaultsPort | null;
  defaultOpenerPort?: DefaultOpenerPort | null;
  vaults: VaultMeta[];
  loadingVaults?: boolean;
  sharedExists?: boolean;
  embed?: boolean;
  addCreatedVault?: (v: VaultMeta) => void;
}) {
  const { dialogs, onCreatedVault } = useOnboardingFlow({
    vaultsPort: props.vaultsPort,
    defaultOpenerPort: props.defaultOpenerPort ?? null,
    vaults: props.vaults,
    loadingVaults: props.loadingVaults ?? false,
    sharedExists: props.sharedExists ?? false,
    embed: props.embed ?? false,
    isDesktop: props.vaultsPort !== null,
    addCreatedVault: props.addCreatedVault ?? (() => {}),
  });
  return (
    <>
      <button type="button" onClick={() => onCreatedVault({ id: "new", name: "New" })}>
        made-in-new-vault-dialog
      </button>
      {dialogs}
    </>
  );
}

function show(props: Parameters<typeof Harness>[0]) {
  return render(
    withPorts(
      {
        ...(props.vaultsPort ? { vaults: props.vaultsPort } : {}),
        ...(props.defaultOpenerPort ? { defaultOpener: props.defaultOpenerPort } : {}),
      },
      <Harness {...props} />
    )
  );
}

const work = { id: "v1", name: "Work" };

beforeEach(() => {
  resetOnboardingForTests();
  json.mockReset();
  request.mockReset();
});

describe("planOnboarding", () => {
  it("creates a vault first for an account with none", () => {
    expect(planOnboarding({ noVaults: true, connectSeen: false, machine: null, mountChoices: 0, opener: "skip" })).toEqual(["create", "connect"]);
    expect(planOnboarding({ noVaults: true, connectSeen: true, machine: null, mountChoices: 0, opener: "skip" })).toEqual(["create"]);
  });

  it("puts opening markdown files last, whenever the Mac has something to say about it", () => {
    const mac = { mountedCount: 1, offered: true };
    expect(planOnboarding({ noVaults: true, connectSeen: false, machine: mac, mountChoices: 0, opener: "ask" })).toEqual(["create", "connect", "opener"]);
    expect(planOnboarding({ noVaults: false, connectSeen: true, machine: mac, mountChoices: 0, opener: "already" })).toEqual(["opener"]);
    expect(planOnboarding({ noVaults: false, connectSeen: false, machine: { mountedCount: 0, offered: false }, mountChoices: 1, opener: "ask" })).toEqual(["mount", "connect", "opener"]);
    expect(planOnboarding({ noVaults: false, connectSeen: true, machine: mac, mountChoices: 0, opener: "skip" })).toEqual([]);
  });

  it("offers a mount only on a Mac never offered, with nothing here and something to put here", () => {
    const base = { noVaults: false, connectSeen: true, mountChoices: 1, opener: "skip" as const };
    expect(planOnboarding({ ...base, machine: { mountedCount: 0, offered: false } })).toEqual(["mount"]);
    expect(planOnboarding({ ...base, machine: { mountedCount: 0, offered: true } })).toEqual([]);
    expect(planOnboarding({ ...base, machine: { mountedCount: 1, offered: false } })).toEqual([]);
    expect(planOnboarding({ ...base, mountChoices: 0, machine: { mountedCount: 0, offered: false } })).toEqual([]);
    expect(planOnboarding({ ...base, connectSeen: false, machine: null })).toEqual(["connect"]);
  });
});

describe("useOnboardingFlow in a browser", () => {
  it("a new account: create, then connect, recorded as seen once it shows", async () => {
    profile(false);
    const added = vi.fn();
    show({ vaultsPort: null, vaults: [], addCreatedVault: added });
    expect(await screen.findByText("Step 1 of 2")).toBeTruthy();
    request.mockResolvedValueOnce({ ok: true, json: async () => ({ vault: work }) });
    fireEvent.click(screen.getByText("Create vault"));
    expect(await screen.findByText("Step 2 of 2")).toBeTruthy();
    expect(added).toHaveBeenCalledWith(work);
    await waitFor(() => expect(json).toHaveBeenCalledWith("/api/v1/me/connect-modal", { method: "POST" }));
    fireEvent.click(screen.getByText("Not now"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("an account with vaults that never saw it: connect on load, once per page", async () => {
    profile(false);
    const first = show({ vaultsPort: null, vaults: [work] });
    expect(await screen.findByText("Connect an agent")).toBeTruthy();
    expect(screen.queryByText(/Step \d/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    first.unmount();
    // A remount (route change) neither asks again nor reopens it.
    show({ vaultsPort: null, vaults: [work] });
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(json.mock.calls.filter((c) => c[0] === "/api/v1/me/profile")).toHaveLength(1);
  });

  it("nothing for an account that has seen it, or whose profile cannot be read", async () => {
    profile(true);
    show({ vaultsPort: null, vaults: [work] });
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();

    resetOnboardingForTests();
    profile("fail");
    show({ vaultsPort: null, vaults: [work] });
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("waits for the vault list, and asks nothing inside an AI app's card", async () => {
    profile(false);
    const view = show({ vaultsPort: null, vaults: [], loadingVaults: true });
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
    view.unmount();

    resetOnboardingForTests();
    json.mockReset();
    show({ vaultsPort: null, vaults: [work], embed: true });
    await act(async () => {});
    expect(json).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("an account with only shared documents is not asked to create a vault", async () => {
    profile(true);
    show({ vaultsPort: null, vaults: [], sharedExists: true });
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("drops a profile answer that arrives after the shell went away", async () => {
    let answer: (p: object) => void = () => {};
    let fail: (e: Error) => void = () => {};
    json.mockReturnValueOnce(new Promise((r) => (answer = r)));
    show({ vaultsPort: null, vaults: [work] }).unmount();
    answer({ connect_modal_seen: false });
    await act(async () => {});

    resetOnboardingForTests();
    json.mockReturnValueOnce(new Promise((_r, j) => (fail = j)));
    show({ vaultsPort: null, vaults: [work] }).unmount();
    fail(new Error("late"));
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a vault from the New vault dialog brings the connect step to someone who has not seen it", async () => {
    profile(true);
    const seen = show({ vaultsPort: null, vaults: [work] });
    await act(async () => {});
    fireEvent.click(screen.getByText("made-in-new-vault-dialog"));
    expect(screen.queryByRole("dialog")).toBeNull();
    seen.unmount();

    resetOnboardingForTests();
    profile(false);
    const added = vi.fn();
    const view = show({ vaultsPort: null, vaults: [], sharedExists: true, addCreatedVault: added });
    // Seen is unknown until the profile answers: nothing yet.
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => {});
    // It answered unseen and the plan opened connect; close it, then make a
    // vault: it does not come back, it has been seen.
    fireEvent.click(await screen.findByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByText("made-in-new-vault-dialog"));
    expect(added).toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    view.unmount();
  });

  it("opens connect for a vault made in the New vault dialog when nothing else is open", async () => {
    // The page decided already (nothing to show), the profile said unseen, and
    // the connect step has not come up yet.
    profile(false);
    const view = show({ vaultsPort: null, vaults: [], loadingVaults: true });
    await act(async () => {});
    fireEvent.click(screen.getByText("made-in-new-vault-dialog"));
    expect(await screen.findByText("Connect an agent")).toBeTruthy();
    view.unmount();
  });
});

describe("useOnboardingFlow on a Mac", () => {
  it("offers to keep a vault as files, recorded once, then connect", async () => {
    profile(false);
    const vaults = fakeVaultsPort();
    show({ vaultsPort: vaults, vaults: [work, { id: SHARED_SCOPE, name: "Shared" }] });
    expect(await screen.findByText("Keep your documents as files on this Mac")).toBeTruthy();
    expect(screen.getByText("Step 1 of 2")).toBeTruthy();
    // The shared view is never offered as a vault to mount.
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
    await waitFor(() => expect(vaults.markFirstMountOffered).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText("Not now"));
    expect(await screen.findByText("Step 2 of 2")).toBeTruthy();
  });

  it("the mount step alone closes the modal when done", async () => {
    profile(true);
    show({ vaultsPort: fakeVaultsPort(), vaults: [work] });
    expect(await screen.findByText("Keep your documents as files on this Mac")).toBeTruthy();
    expect(screen.queryByText(/Step \d/)).toBeNull();
    fireEvent.click(screen.getByText("Not now"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("a mount that finishes after the modal was closed leaves it closed", async () => {
    profile(true);
    let finish: (r: object) => void = () => {};
    const vaults = fakeVaultsPort({ mount: vi.fn().mockReturnValueOnce(new Promise((r) => (finish = r))) });
    show({ vaultsPort: vaults, vaults: [work] });
    await screen.findByText("~/Markbase/Work");
    fireEvent.click(screen.getByText("Sync to this Mac"));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(async () => finish({ ok: true, dir: "/Users/me/Markbase/Work" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("no offer when a vault is already here, the Mac was asked, or the bridge fails", async () => {
    profile(true);
    show({ vaultsPort: fakeVaultsPort({ mounted: vi.fn(async () => [{ vaultId: "v1", name: "Work", dir: "/w" }]) }), vaults: [work] });
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();

    resetOnboardingForTests();
    profile(true);
    show({ vaultsPort: fakeVaultsPort({ firstMountOffered: vi.fn(async () => true) }), vaults: [work] });
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();

    resetOnboardingForTests();
    profile(true);
    show({ vaultsPort: fakeVaultsPort({ mounted: vi.fn(async () => Promise.reject(new Error("ipc"))) }), vaults: [work] });
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("drops a machine answer that arrives after the shell went away", async () => {
    profile(true);
    let answer: (m: []) => void = () => {};
    let fail: (e: Error) => void = () => {};
    const late = fakeVaultsPort({
      mounted: vi
        .fn()
        .mockReturnValueOnce(new Promise((r) => (answer = r)))
        .mockReturnValueOnce(new Promise((_r, j) => (fail = j))),
    });
    show({ vaultsPort: late, vaults: [work] }).unmount();
    answer([]);
    await act(async () => {});
    show({ vaultsPort: late, vaults: [work] }).unmount();
    fail(new Error("late"));
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks about opening markdown files last, recorded as the step comes up", async () => {
    profile(false);
    const opener = fakeDefaultOpenerPort();
    show({ vaultsPort: fakeVaultsPort({ firstMountOffered: vi.fn(async () => true) }), defaultOpenerPort: opener, vaults: [work] });
    expect(await screen.findByText("Connect an agent")).toBeTruthy();
    expect(screen.getByText("Step 1 of 2")).toBeTruthy();
    expect(opener.markOffered).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Not now"));
    expect(await screen.findByText("Open markdown files with Markbase")).toBeTruthy();
    expect(screen.getByText("Step 2 of 2")).toBeTruthy();
    await waitFor(() => expect(opener.markOffered).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText("Set as default"));
    await waitFor(() => expect(opener.accept).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("says so, once, on a Mac where markdown files open here already", async () => {
    profile(true);
    const opener = fakeDefaultOpenerPort({ status: vi.fn(async () => "already" as const) });
    show({ vaultsPort: fakeVaultsPort({ firstMountOffered: vi.fn(async () => true) }), defaultOpenerPort: opener, vaults: [work] });
    expect(await screen.findByText("Markdown files open in Markbase")).toBeTruthy();
    expect(screen.queryByText(/Step \d/)).toBeNull();
    await waitFor(() => expect(opener.markOffered).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText("Done"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(opener.accept).not.toHaveBeenCalled();
  });

  it("asks nothing about files when the Mac has nothing to say, or cannot say", async () => {
    profile(true);
    const machine = () => fakeVaultsPort({ firstMountOffered: vi.fn(async () => true) });
    show({ vaultsPort: machine(), defaultOpenerPort: fakeDefaultOpenerPort({ status: vi.fn(async () => "skip" as const) }), vaults: [work] });
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();

    resetOnboardingForTests();
    profile(true);
    show({ vaultsPort: machine(), defaultOpenerPort: fakeDefaultOpenerPort({ status: vi.fn(async () => Promise.reject(new Error("ipc"))) }), vaults: [work] });
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("drops a file answer that arrives after the shell went away", async () => {
    profile(true);
    let answer: (s: "ask") => void = () => {};
    let fail: (e: Error) => void = () => {};
    const late = fakeDefaultOpenerPort({
      status: vi
        .fn()
        .mockReturnValueOnce(new Promise((r) => (answer = r)))
        .mockReturnValueOnce(new Promise((_r, j) => (fail = j))),
    });
    const machine = fakeVaultsPort({ firstMountOffered: vi.fn(async () => true) });
    show({ vaultsPort: machine, defaultOpenerPort: late, vaults: [work] }).unmount();
    answer("ask");
    await act(async () => {});
    show({ vaultsPort: machine, defaultOpenerPort: late, vaults: [work] }).unmount();
    fail(new Error("late"));
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("the menu's Mount a Vault shows the picker for vaults not here yet", async () => {
    profile(true);
    let request: () => void = () => {};
    const mounted = vi
      .fn()
      .mockResolvedValueOnce([]) // the flow's own read
      .mockResolvedValueOnce([{ vaultId: "v1", name: "Work", dir: "/w" }])
      .mockResolvedValueOnce([]);
    const vaults = fakeVaultsPort({
      mounted,
      firstMountOffered: vi.fn(async () => true),
      onMountRequest: vi.fn((cb: () => void) => {
        request = cb;
        return () => {};
      }),
    });
    show({ vaultsPort: vaults, vaults: [work, { id: "v2", name: "Home" }] });
    await act(async () => {});
    await act(async () => request());
    expect(await screen.findByText("Keep “Home” as files on this Mac")).toBeTruthy();
    fireEvent.click(screen.getByText("Cancel"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(async () => request());
    expect(await screen.findByText("Keep your documents as files on this Mac")).toBeTruthy();
    expect(screen.getAllByRole("radio")).toHaveLength(2);
  });
});
