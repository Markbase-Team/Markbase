import { describe, expect, it, vi } from "vitest";
import {
  MOUNT_REQUEST_CHANNEL,
  checkVaultFolder,
  ensureFolder,
  externalLinkRoute,
  firstMountOffered,
  mountOutcome,
  recordFirstMountOffered,
  requestMountInWindow,
  windowOperator,
  type FolderCheckDeps,
  type MountRequestWindow,
} from "../src/vault-mount-host";

// The desktop's mount decisions, with Electron and the disk replaced by fakes.

function deps(over: Partial<FolderCheckDeps> = {}): FolderCheckDeps {
  return {
    defaultDir: (name) => `/Users/me/Markbase/${name}`,
    refusalForNew: () => null,
    refusalForExisting: () => null,
    exists: () => true,
    countMarkdown: () => 3,
    ...over,
  };
}

describe("checkVaultFolder", () => {
  it("answers the default folder and its markdown count for a new vault", () => {
    expect(checkVaultFolder(deps(), "Work")).toEqual({ dir: "/Users/me/Markbase/Work", markdown: 3 });
  });

  it("uses the folder asked about, and counts nothing in a folder not made yet", () => {
    expect(checkVaultFolder(deps({ exists: () => false }), "Work", "/tmp/w")).toEqual({ dir: "/tmp/w", markdown: 0 });
  });

  it("says why a new vault may not have the folder", () => {
    const refusalForNew = vi.fn(() => "It belongs to another vault.");
    expect(checkVaultFolder(deps({ refusalForNew }), "Work", "/tmp/w")).toEqual({ refused: "It belongs to another vault." });
    expect(refusalForNew).toHaveBeenCalledWith("/tmp/w", "Work");
  });

  it("checks an existing vault against its own id, naming it 'this vault' when it has no name", () => {
    const refusalForExisting = vi.fn((_d: string, _id: string, _n: string): string | null => "Overlaps.");
    expect(checkVaultFolder(deps({ refusalForExisting }), "", "/tmp/w", "v1")).toEqual({ refused: "Overlaps." });
    expect(refusalForExisting).toHaveBeenCalledWith("/tmp/w", "v1", "this vault");
    refusalForExisting.mockReturnValueOnce(null);
    expect(checkVaultFolder(deps({ refusalForExisting }), "Work", undefined, "v1")).toEqual({
      dir: "/Users/me/Markbase/Work",
      markdown: 3,
    });
  });
});

describe("ensureFolder", () => {
  it("does nothing with no folder or one that exists", () => {
    const mkdir = vi.fn();
    expect(ensureFolder(undefined, { exists: () => false, mkdir })).toBeNull();
    expect(ensureFolder("/a", { exists: () => true, mkdir })).toBeNull();
    expect(mkdir).not.toHaveBeenCalled();
  });

  it("makes a missing folder", () => {
    const mkdir = vi.fn();
    expect(ensureFolder("/a/b", { exists: () => false, mkdir })).toBeNull();
    expect(mkdir).toHaveBeenCalledWith("/a/b");
  });

  it("says why it could not, for an Error and for anything else thrown", () => {
    const fail = (thrown: unknown) =>
      ensureFolder("/ro", {
        exists: () => false,
        mkdir: () => {
          throw thrown;
        },
      });
    expect(fail(new Error("EACCES"))).toBe("Couldn't create /ro: EACCES");
    expect(fail("nope")).toBe("Couldn't create /ro: nope");
  });
});

describe("windowOperator", () => {
  it("approves a big folder only when the window agreed", async () => {
    const log = vi.fn();
    const yes = windowOperator({ adopt: true, log, pickFolder: async () => null });
    const no = windowOperator({ adopt: false, log, pickFolder: async () => null });
    const req = { action: "That folder holds 90 markdown files", detail: "", confirmLabel: "Sync" };
    expect(await yes.operator.approve(req)).toBe(true);
    expect(await no.operator.approve(req)).toBe(false);
    expect(log).toHaveBeenCalledWith("That folder holds 90 markdown files: agreed in the window");
    expect(log).toHaveBeenCalledWith("That folder holds 90 markdown files: not agreed, not mounted");
  });

  it("never offers a list, and picks folders with the system picker", async () => {
    const pickFolder = vi.fn(async () => "/picked");
    const { operator } = windowOperator({ adopt: false, log: () => {}, pickFolder });
    expect(await operator.chooseOption({ question: "Which?", options: [{ label: "a", value: 1 }] })).toBeNull();
    expect(await operator.chooseFolder({ purpose: "Choose", startAt: "/home" })).toBe("/picked");
    expect(pickFolder).toHaveBeenCalledWith("Choose", "/home");
  });

  it("has no folder picker of its own when the window already named the folder", async () => {
    const { operator } = windowOperator({ adopt: false, log: () => {} });
    expect(await operator.chooseFolder({ purpose: "Choose" })).toBeNull();
  });

  it("keeps the flow's error as the refusal and logs every event and progress", () => {
    const log = vi.fn();
    const { operator, refusal } = windowOperator({ adopt: false, log, pickFolder: async () => null });
    expect(refusal()).toBeNull();
    operator.reportEvent({ level: "info", message: "fine" });
    expect(refusal()).toBeNull();
    operator.reportEvent({ level: "error", message: "It sits inside another vault." });
    expect(refusal()).toBe("It sits inside another vault.");
    operator.reportProgress({ task: "Work", done: 1, total: 2 });
    expect(log).toHaveBeenCalledWith("[info] fine");
    expect(log).toHaveBeenCalledWith("[progress] Work: 1/2");
  });
});

describe("mountOutcome", () => {
  it("maps every way the flow ends", () => {
    expect(mountOutcome({ ok: true, dir: "/d" }, null)).toEqual({ ok: true, dir: "/d" });
    expect(mountOutcome({ ok: false, reason: "refused" }, "Overlaps.")).toEqual({ ok: false, error: "Overlaps." });
    expect(mountOutcome({ ok: false, reason: "refused" }, null)).toEqual({ ok: false, error: "That folder can't hold this vault." });
    expect(mountOutcome({ ok: false, reason: "declined" }, null).error).toMatch(/Confirm to sync them all/);
    expect(mountOutcome({ ok: false, reason: "canceled" }, null)).toEqual({ ok: false, canceled: true });
  });
});

describe("requestMountInWindow", () => {
  function fakeWindow(loading: boolean, destroyed = false) {
    let loaded: (() => void) | null = null;
    const win: MountRequestWindow & { gone: boolean } = {
      gone: destroyed,
      isDestroyed: () => win.gone,
      webContents: {
        isLoading: () => loading,
        once: (_e, cb) => {
          loaded = cb;
        },
        send: vi.fn(),
      },
    };
    return { win, finishLoad: () => loaded?.() };
  }

  it("does nothing without a live window", () => {
    requestMountInWindow(null);
    requestMountInWindow(undefined);
    const { win } = fakeWindow(false, true);
    requestMountInWindow(win);
    expect(win.webContents.send).not.toHaveBeenCalled();
  });

  it("asks a loaded window at once", () => {
    const { win } = fakeWindow(false);
    requestMountInWindow(win);
    expect(win.webContents.send).toHaveBeenCalledWith(MOUNT_REQUEST_CHANNEL);
  });

  it("asks a loading window once it has loaded, unless it closed meanwhile", () => {
    const a = fakeWindow(true);
    requestMountInWindow(a.win);
    expect(a.win.webContents.send).not.toHaveBeenCalled();
    a.finishLoad();
    expect(a.win.webContents.send).toHaveBeenCalledWith(MOUNT_REQUEST_CHANNEL);

    const b = fakeWindow(true);
    requestMountInWindow(b.win);
    b.win.gone = true;
    b.finishLoad();
    expect(b.win.webContents.send).not.toHaveBeenCalled();
  });
});

describe("the first-mount offer", () => {
  it("is recorded once, keeping the first time", () => {
    const settings: { firstMountPromptedAt?: string } = {};
    expect(firstMountOffered(settings)).toBe(false);
    expect(recordFirstMountOffered(settings, new Date("2026-11-30T00:00:00Z"))).toBe(true);
    expect(firstMountOffered(settings)).toBe(true);
    expect(recordFirstMountOffered(settings, new Date("2027-01-01T00:00:00Z"))).toBe(false);
    expect(settings.firstMountPromptedAt).toBe("2026-11-30T00:00:00.000Z");
  });
});

describe("externalLinkRoute", () => {
  it("routes web, file and agent install links, and drops the rest", () => {
    expect(externalLinkRoute("https://markbase.so")).toBe("web");
    expect(externalLinkRoute("http://localhost:3000")).toBe("web");
    expect(externalLinkRoute("file:///Users/me/a.pdf")).toBe("file");
    expect(externalLinkRoute("vscode:mcp/install?%7B%7D")).toBe("agent-install");
    expect(externalLinkRoute("mailto:a@example.com")).toBeNull();
  });
});
