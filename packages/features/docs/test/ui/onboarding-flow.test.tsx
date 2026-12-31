// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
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
// The tour itself is checked in onboarding-tour.test.tsx.
vi.mock("../../src/ui/onboarding-tour", () => ({
  OnboardingTour: ({ docTitle, part, onLast, onDone }: { docTitle: string; part: string; onLast: () => void; onDone: () => void }) =>
    part === "waiting" ? null : <button type="button" onClick={part === "document" ? onLast : onDone}>{part === "document" ? `tour of ${docTitle}` : "the agent button"}</button>,
}));
vi.mock("../../src/funnels", () => ({ docsFunnel: { track: () => {} } }));
vi.mock("../../src/ui/embed-mode", () => ({ useEmbedMode: () => false }));

const { planOnboarding: plan, requestConnect, resetOnboardingForTests, useOnboardingFlow } = await import("../../src/ui/onboarding-flow");
const { SHARED_SCOPE } = await import("../../src/ui/scope");
type PlanInput = Parameters<typeof plan>[0];
/** Where no agent can chat, and the account has vaults of its own to work in, unless a test says so. */
const planOnboarding = (input: Omit<PlanInput, "agentHere" | "onlyShared"> & Partial<PlanInput>) => plan({ agentHere: false, onlyShared: false, ...input });

/** What asking for the first vault answers; null fails. */
let firstVault: VaultMeta | null = null;

/** The profile says whether the connect step was seen; POSTs succeed. */
function profile(seen: boolean | "fail") {
  json.mockImplementation(async (path: string) => {
    if (path === "/api/v1/me/profile") {
      if (seen === "fail") throw new Error("offline");
      return { connect_modal_seen: seen };
    }
    if (path === "/api/v1/me/first-vault") {
      if (firstVault === null) throw new Error("no vault");
      return { vault: firstVault };
    }
    return {};
  });
}

/** The step about dreams, which the shell draws: it passes at once, as where there are none, unless a test shows it. */
let showDream = false;
function DreamStep({ up, onDone }: { up: boolean; onDone: () => void }) {
  useEffect(() => {
    if (up && !showDream) onDone();
  }, [up, onDone]);
  return up && showDream ? <button type="button" onClick={onDone}>about dreams</button> : null;
}

function Harness(props: {
  vaultsPort: VaultsPort | null;
  defaultOpenerPort?: DefaultOpenerPort | null;
  vaults: VaultMeta[];
  loadingVaults?: boolean;
  sharedExists?: boolean;
  embed?: boolean;
  agentHere?: boolean;
  addCreatedVault?: (v: VaultMeta) => void;
  tourDoc?: { id: string; title: string } | null;
  openTourDoc?: (doc: { id: string }) => void;
}) {
  const { dialogs, onCreatedVault, settingUp, settled, dreamStep, nextStep, askStep, endAsk } = useOnboardingFlow({
    vaultsPort: props.vaultsPort,
    defaultOpenerPort: props.defaultOpenerPort ?? null,
    vaults: props.vaults,
    loadingVaults: props.loadingVaults ?? false,
    sharedExists: props.sharedExists ?? false,
    embed: props.embed ?? false,
    isDesktop: props.vaultsPort !== null,
    agentHere: props.agentHere ?? false,
    addCreatedVault: props.addCreatedVault ?? (() => {}),
    userId: "u1",
    // An account whose vault has no tour document in it, unless a test says so.
    tourDoc: "tourDoc" in props ? props.tourDoc : null,
    openTourDoc: props.openTourDoc ?? (() => {}),
    onTourDoc: true, playTourEdit: async () => {},
  });
  return (
    <>
      <button type="button" onClick={() => onCreatedVault({ id: "new", name: "New" })}>
        made-in-new-vault-dialog
      </button>
      {settingUp && <p>setting up</p>}
      {settled && <p>settled</p>}
      {askStep && <button type="button" onClick={endAsk}>what are you working on</button>}
      <DreamStep up={dreamStep} onDone={nextStep} />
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

/** The connect step ends by pressing an agent, then Continue. */
async function connectAnAgent() {
  fireEvent.click(await screen.findByText("Cursor"));
  fireEvent.click(screen.getByText("Continue"));
}

beforeEach(() => {
  showDream = false;
  resetOnboardingForTests();
  json.mockReset();
  request.mockReset();
  firstVault = null;
});

describe("planOnboarding", () => {
  it("creates a vault first for an account with none, and asks nothing about it when it is new and on the website", () => {
    expect(planOnboarding({ noVaults: true, connectSeen: false, machine: null, mountChoices: 0, opener: "skip" })).toEqual(["vault", "tour", "dream", "agents", "connect"]);
    expect(planOnboarding({ noVaults: true, connectSeen: true, machine: null, mountChoices: 0, opener: "skip" })).toEqual(["create"]);
  });

  it("asks a new account on the website what they are working on, once its vault is there, where Markbase has an agent of its own", () => {
    expect(planOnboarding({ noVaults: true, connectSeen: false, machine: null, mountChoices: 0, opener: "skip", agentHere: true })).toEqual(["vault", "ask"]);
  });

  it("puts opening markdown files after the vault and before the tour, whenever the Mac has something to say about it", () => {
    const mac = { mountedCount: 1, offered: true };
    expect(planOnboarding({ noVaults: true, connectSeen: false, machine: mac, mountChoices: 0, opener: "ask" })).toEqual(["create", "opener", "tour", "dream", "agents", "connect"]);
    expect(planOnboarding({ noVaults: false, connectSeen: true, machine: mac, mountChoices: 0, opener: "already" })).toEqual(["opener"]);
    expect(planOnboarding({ noVaults: false, connectSeen: false, machine: { mountedCount: 0, offered: false }, mountChoices: 1, opener: "ask" })).toEqual(["mount", "opener", "tour", "dream", "agents", "connect"]);
    expect(planOnboarding({ noVaults: false, connectSeen: true, machine: mac, mountChoices: 0, opener: "skip" })).toEqual([]);
  });

  it("asks what they are working on instead of all that, where an agent can chat", () => {
    const mac = { mountedCount: 0, offered: false };
    const base = { connectSeen: false, machine: mac, mountChoices: 0, opener: "ask" as const, agentHere: true };
    expect(planOnboarding({ ...base, noVaults: true })).toEqual(["create", "ask"]);
    expect(planOnboarding({ ...base, noVaults: false, mountChoices: 1 })).toEqual(["mount", "ask"]);
    expect(planOnboarding({ ...base, noVaults: false, machine: { mountedCount: 1, offered: true } })).toEqual(["ask"]);
    // They have been through it, on this device or another.
    expect(planOnboarding({ ...base, noVaults: false, connectSeen: true, machine: { mountedCount: 1, offered: true } })).toEqual(["opener"]);
    // No vault of theirs for an agent to write in.
    expect(planOnboarding({ ...base, noVaults: false, onlyShared: true })).toEqual(["opener", "tour", "dream", "agents", "connect"]);
  });

  it("offers a mount only on a Mac never offered, with nothing here and something to put here", () => {
    const base = { noVaults: false, connectSeen: true, mountChoices: 1, opener: "skip" as const };
    expect(planOnboarding({ ...base, machine: { mountedCount: 0, offered: false } })).toEqual(["mount"]);
    expect(planOnboarding({ ...base, machine: { mountedCount: 0, offered: true } })).toEqual([]);
    expect(planOnboarding({ ...base, machine: { mountedCount: 1, offered: false } })).toEqual([]);
    expect(planOnboarding({ ...base, mountChoices: 0, machine: { mountedCount: 0, offered: false } })).toEqual([]);
    expect(planOnboarding({ ...base, connectSeen: false, machine: null })).toEqual(["tour", "dream", "agents", "connect"]);
  });
});

describe("useOnboardingFlow in a browser", () => {
  it("a new account: its vault is made for it, then the tour, dreams, the agent button and connect, recorded as seen once it shows", async () => {
    profile(false);
    showDream = true;
    firstVault = work;
    const added = vi.fn();
    const opened = vi.fn();
    const tourDoc = { id: "d1", title: "What you can do" };
    const view = show({ vaultsPort: null, vaults: [], addCreatedVault: added, tourDoc: undefined, openTourDoc: opened });
    expect(screen.getByText("setting up")).toBeTruthy();
    await waitFor(() => expect(added).toHaveBeenCalledWith(work));
    expect(json.mock.calls.filter((c) => c[0] === "/api/v1/me/first-vault")).toEqual([["/api/v1/me/first-vault", { method: "POST" }]]);
    // Its documents are not read yet: the tour waits for them.
    expect(screen.queryByText(/tour of/)).toBeNull();
    view.rerender(withPorts({}, <Harness vaultsPort={null} vaults={[work]} tourDoc={tourDoc} openTourDoc={opened} />));
    expect(await screen.findByText("tour of What you can do")).toBeTruthy();
    expect(opened).toHaveBeenCalledWith(tourDoc);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(json).not.toHaveBeenCalledWith("/api/v1/me/connect-modal", { method: "POST" });
    fireEvent.click(screen.getByText("tour of What you can do"));
    // What a dream is, before the agent button takes them out of Markbase.
    expect(screen.queryByText("the agent button")).toBeNull();
    fireEvent.click(screen.getByText("about dreams"));
    expect(screen.queryByText("Do this with your own agent")).toBeNull();
    fireEvent.click(screen.getByText("the agent button"));
    expect(await screen.findByText("Do this with your own agent")).toBeTruthy();
    await waitFor(() => expect(json).toHaveBeenCalledWith("/api/v1/me/connect-modal", { method: "POST" }));
    expect(screen.queryByText("settled")).toBeNull();
    await connectAnAgent();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(opened).toHaveBeenCalledTimes(1);
    expect(screen.getByText("settled")).toBeTruthy();
  });

  it("asks a new account for its vault when making one failed", async () => {
    profile(false);
    show({ vaultsPort: null, vaults: [] });
    expect(await screen.findByText("Create your first vault")).toBeTruthy();
    request.mockResolvedValueOnce({ ok: true, json: async () => ({ vault: work }) });
    fireEvent.click(screen.getByText("Create vault"));
    expect(await screen.findByText("Do this with your own agent")).toBeTruthy();
  });

  it("opens connect when it is asked for, and lets them put it off", async () => {
    profile(true);
    show({ vaultsPort: null, vaults: [work] });
    await act(async () => {});
    act(() => requestConnect());
    expect(await screen.findByText("Do this with your own agent")).toBeTruthy();
    expect(screen.queryByText("settled")).toBeNull();
    fireEvent.click(screen.getByText("Later"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText("settled")).toBeTruthy();
  });

  it("an account with vaults that never saw it: connect on load, once per page", async () => {
    profile(false);
    const first = show({ vaultsPort: null, vaults: [work] });
    expect(await screen.findByText("Do this with your own agent")).toBeTruthy();
    await connectAnAgent();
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
    // It answered unseen and the plan opened connect; finish it, then make a
    // vault: it does not come back, it has been seen.
    await connectAnAgent();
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
    expect(await screen.findByText("Do this with your own agent")).toBeTruthy();
    view.unmount();
  });
});

describe("useOnboardingFlow on a Mac", () => {
  it("offers to keep a vault as files, recorded once, then connect", async () => {
    profile(false);
    const vaults = fakeVaultsPort();
    show({ vaultsPort: vaults, vaults: [work, { id: SHARED_SCOPE, name: "Shared" }] });
    expect(await screen.findByText("Keep your documents as files on this Mac")).toBeTruthy();
    // The shared view is never offered as a vault to mount.
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
    await waitFor(() => expect(vaults.markFirstMountOffered).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("Not now")).toBeNull();
    fireEvent.click(await screen.findByText("Sync to this Mac"));
    expect(await screen.findByText("Do this with your own agent")).toBeTruthy();
  });

  it("the mount step alone closes the modal when done", async () => {
    profile(true);
    show({ vaultsPort: fakeVaultsPort(), vaults: [work] });
    expect(await screen.findByText("Keep your documents as files on this Mac")).toBeTruthy();
    fireEvent.click(await screen.findByText("Sync to this Mac"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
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

  it("asks about opening markdown files before connecting an agent, recorded once it is answered", async () => {
    profile(false);
    const opener = fakeDefaultOpenerPort();
    show({ vaultsPort: fakeVaultsPort({ firstMountOffered: vi.fn(async () => true) }), defaultOpenerPort: opener, vaults: [work] });
    expect(await screen.findByText("Open markdown files with Markbase")).toBeTruthy();
    expect(screen.queryByText("Do this with your own agent")).toBeNull();
    expect(opener.markAnswered).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Set as default"));
    await waitFor(() => expect(opener.accept).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(opener.markAnswered).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Do this with your own agent")).toBeTruthy();
    await connectAnAgent();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("says so, once, on a Mac where markdown files open here already", async () => {
    profile(true);
    const opener = fakeDefaultOpenerPort({ status: vi.fn(async () => "already" as const) });
    show({ vaultsPort: fakeVaultsPort({ firstMountOffered: vi.fn(async () => true) }), defaultOpenerPort: opener, vaults: [work] });
    expect(await screen.findByText("Markdown files open in Markbase")).toBeTruthy();
    fireEvent.click(screen.getByText("Done"));
    expect(opener.markAnswered).toHaveBeenCalledTimes(1);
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

describe("the first screen", () => {
  const mounted = () => fakeVaultsPort({ mounted: vi.fn(async () => [{ vaultId: "v1", dir: "/Users/me/Markbase/Work" }]), firstMountOffered: vi.fn(async () => true) });
  const seen = () => json.mock.calls.filter(([path]) => path === "/api/v1/me/connect-modal").length;

  it("counts as the connect step once it is answered, not before, and nothing else is asked on this page", async () => {
    profile(false);
    show({ vaultsPort: mounted(), defaultOpenerPort: fakeDefaultOpenerPort(), vaults: [work], agentHere: true });
    const ask = await screen.findByText("what are you working on");
    expect(seen()).toBe(0);
    fireEvent.click(ask);
    await waitFor(() => expect(seen()).toBe(1));
    expect(screen.queryByText("what are you working on")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    // A dream is not offered over the document being written.
    expect(screen.queryByText("settled")).toBeNull();
  });

  it("lets someone connect an agent from it, and is there again afterwards", async () => {
    profile(false);
    show({ vaultsPort: mounted(), vaults: [work], agentHere: true });
    await screen.findByText("what are you working on");
    act(() => requestConnect());
    await connectAnAgent();
    expect(await screen.findByText("what are you working on")).toBeTruthy();
    expect(seen()).toBe(1);
  });
});
