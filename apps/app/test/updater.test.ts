import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UPDATE_CHECK_INTERVAL_MS, UPDATE_FIRST_CHECK_DELAY_MS } from "../src/update-state";

// The auto-updater's behaviour with Electron and electron-updater replaced by
// fakes: what it checks, what it tells the person, and that nothing restarts
// unless they say so.

interface FakeUpdater extends EventEmitter {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowPrerelease: boolean;
  logger: { info(m: string): void; warn(m: string): void; error(m: string): void; debug(m: string): void } | null;
  setFeedURL: ReturnType<typeof vi.fn>;
  checkForUpdates: ReturnType<typeof vi.fn>;
  downloadUpdate: ReturnType<typeof vi.fn>;
  quitAndInstall: ReturnType<typeof vi.fn>;
}

const fake = vi.hoisted(() => ({
  isPackaged: true,
  supported: true,
  answer: 0,
  notices: [] as { opts: { title: string; body: string }; handlers: Map<string, () => void>; shown: boolean; closed: boolean }[],
  showMessageBox: null as null | ReturnType<typeof import("vitest").vi.fn>,
}));

const updater = new EventEmitter() as FakeUpdater;
/** Electron's own updater (Squirrel), which unpacks what electron-updater downloaded. */
const squirrel = new EventEmitter();

/** A version downloads and Squirrel finishes unpacking it. */
function arrive(version: string): void {
  updater.emit("update-downloaded", { version });
  squirrel.emit("update-downloaded");
}

/** Let the answer to a dialog through. */
async function answered(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

vi.mock("electron-updater", () => ({ autoUpdater: updater }));
vi.mock("electron", () => {
  class Notification {
    handlers = new Map<string, () => void>();
    record: { opts: { title: string; body: string }; handlers: Map<string, () => void>; shown: boolean; closed: boolean };
    constructor(opts: { title: string; body: string }) {
      this.record = { opts, handlers: this.handlers, shown: false, closed: false };
      fake.notices.push(this.record);
    }
    static isSupported(): boolean {
      return fake.supported;
    }
    on(event: string, cb: () => void): void {
      this.handlers.set(event, cb);
    }
    show(): void {
      this.record.shown = true;
    }
    close(): void {
      this.record.closed = true;
    }
  }
  return {
    app: {
      get isPackaged() {
        return fake.isPackaged;
      },
      getVersion: () => "2.2.0",
    },
    dialog: { showMessageBox: (...a: [object]) => fake.showMessageBox?.(...a) },
    Notification,
    autoUpdater: squirrel,
  };
});

const { startUpdater, updateMenuEntries } = await import("../src/updater");

function start() {
  const log = vi.fn();
  const onChange = vi.fn();
  const beforeRestart = vi.fn();
  const u = startUpdater({ log, onChange, beforeRestart });
  return { u, log, onChange, beforeRestart };
}

beforeEach(() => {
  vi.useFakeTimers();
  updater.removeAllListeners();
  squirrel.removeAllListeners();
  updater.setFeedURL = vi.fn();
  updater.checkForUpdates = vi.fn(async () => null);
  updater.downloadUpdate = vi.fn(async () => []);
  updater.quitAndInstall = vi.fn();
  updater.logger = null;
  fake.isPackaged = true;
  fake.supported = true;
  fake.answer = 0;
  fake.notices = [];
  fake.showMessageBox = vi.fn(async () => ({ response: fake.answer }));
  delete process.env.MARKBASE_UPDATE_URL;
});
afterEach(() => vi.useRealTimers());

describe("startUpdater", () => {
  it("is off in a development build", () => {
    fake.isPackaged = false;
    const { u } = start();
    expect(u.active).toBe(false);
    expect(u.menuItem()).toBeNull();
    expect(u.waiting()).toBeNull();
    expect(u.state()).toEqual({ kind: "idle" });
    u.check(true);
    u.restart();
    expect(updater.checkForUpdates).not.toHaveBeenCalled();
  });

  it("downloads in the background and installs on quit, logging through the app's log", () => {
    const { u, log } = start();
    expect(u.active).toBe(true);
    expect(updater.autoInstallOnAppQuit).toBe(true);
    expect(updater.allowPrerelease).toBe(false);
    updater.logger?.info("a");
    updater.logger?.warn("b");
    updater.logger?.error("c");
    updater.logger?.debug("d");
    expect(log.mock.calls.map((c) => c[0])).toEqual(["updater: a", "updater: b", "updater error: c", "updater: d"]);
    expect(updater.setFeedURL).not.toHaveBeenCalled();
  });

  it("uses MARKBASE_UPDATE_URL as a generic feed for testing", () => {
    process.env.MARKBASE_UPDATE_URL = "http://127.0.0.1:8090";
    const { log } = start();
    expect(updater.setFeedURL).toHaveBeenCalledWith({ provider: "generic", url: "http://127.0.0.1:8090/" });
    expect(log).toHaveBeenCalledWith("updater: using MARKBASE_UPDATE_URL http://127.0.0.1:8090/");
  });

  it("checks after launch and then on an interval", () => {
    start();
    vi.advanceTimersByTime(UPDATE_FIRST_CHECK_DELAY_MS);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(UPDATE_CHECK_INTERVAL_MS);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
  });

  it("logs a check that rejects", async () => {
    updater.checkForUpdates = vi.fn(async () => Promise.reject(new Error("offline")));
    const { u, log } = start();
    u.check(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toHaveBeenCalledWith("updater: check failed: offline");
  });

  it("a manual check with nothing new says so; a background one stays quiet", () => {
    const { u, onChange } = start();
    u.check(true);
    updater.emit("checking-for-update");
    expect(u.state()).toEqual({ kind: "checking" });
    expect(u.menuItem()?.enabled).toBe(false);
    // Busy: a second check does not start another.
    u.check(true);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
    updater.emit("update-not-available");
    expect(u.state()).toEqual({ kind: "idle" });
    expect(fake.showMessageBox).toHaveBeenCalledWith(expect.objectContaining({ message: "You're up to date", detail: "Markbase 2.2.0 is the newest version." }));
    u.check(false);
    updater.emit("update-not-available");
    expect(fake.showMessageBox).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalled();
  });

  it("downloads an update, reporting progress every 10%, then announces it once", () => {
    const { u, onChange } = start();
    u.check(true);
    updater.emit("update-available", { version: "2.3.0" });
    expect(fake.showMessageBox).toHaveBeenCalledWith(expect.objectContaining({ message: "Markbase 2.3.0 is available", detail: "It's downloading. You'll be told when it's ready." }));
    expect(u.state()).toEqual({ kind: "downloading", version: "2.3.0", percent: 0 });
    const before = onChange.mock.calls.length;
    updater.emit("download-progress", { percent: 4 });
    expect(onChange.mock.calls.length).toBe(before);
    expect(u.state()).toEqual({ kind: "downloading", version: "2.3.0", percent: 4 });
    updater.emit("download-progress", { percent: 15 });
    expect(onChange.mock.calls.length).toBe(before + 1);
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(1);

    // Downloaded, but nothing to restart into until Squirrel has unpacked it.
    updater.emit("update-downloaded", { version: "2.3.0" });
    expect(u.menuItem()?.enabled).toBe(false);
    expect(fake.notices).toHaveLength(0);
    squirrel.emit("update-downloaded");
    expect(u.state()).toEqual({ kind: "ready", version: "2.3.0" });
    expect(u.menuItem()).toEqual({ label: "Restart to Update to 2.3.0", enabled: true, action: "restart" });
    expect(fake.notices).toHaveLength(1);
    expect(fake.notices[0].opts).toEqual({ title: "Markbase 2.3.0 is ready", body: "Click to restart and update. It also installs when you quit." });
    expect(fake.notices[0].shown).toBe(true);
    updater.emit("download-progress", { percent: 50 });
    expect(u.state()).toEqual({ kind: "ready", version: "2.3.0" });
  });

  it("keeps looking while an update waits, without downloading the same one again", () => {
    const { u } = start();
    arrive("2.3.0");
    vi.advanceTimersByTime(UPDATE_CHECK_INTERVAL_MS);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
    updater.emit("checking-for-update");
    updater.emit("update-available", { version: "2.3.0" });
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
    // The release was taken down: what was unpacked is still there.
    updater.emit("update-not-available");
    expect(u.state()).toEqual({ kind: "ready", version: "2.3.0" });
    expect(fake.notices).toHaveLength(1);
    expect(fake.showMessageBox).not.toHaveBeenCalled();
  });

  it("a newer release replaces the one waiting, so one restart installs the latest", async () => {
    const { u } = start();
    arrive("2.3.0");
    updater.emit("update-available", { version: "2.4.0" });
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(1);
    // The old one can still be taken while the new one downloads...
    updater.emit("download-progress", { percent: 50 });
    expect(u.menuItem()?.label).toBe("Restart to Update to 2.3.0");
    // ...but not while Squirrel swaps them, when neither is there.
    updater.emit("update-downloaded", { version: "2.4.0" });
    expect(u.menuItem()?.enabled).toBe(false);
    // The banner does not blink out meanwhile: it moves to the new version.
    expect(u.waiting()).toBe("2.4.0");
    squirrel.emit("update-downloaded");
    expect(u.menuItem()?.label).toBe("Restart to Update to 2.4.0");
    expect(fake.notices.map((n) => [n.opts.title, n.closed])).toEqual([
      ["Markbase 2.3.0 is ready", true],
      ["Markbase 2.4.0 is ready", false],
    ]);
    u.restart();
    await answered();
    expect(updater.quitAndInstall).toHaveBeenCalledTimes(1);
  });

  it("notifies two versions in a row, then leaves it to the banner", () => {
    const { u } = start();
    expect(u.waiting()).toBeNull();
    for (const version of ["2.3.0", "2.4.0", "2.5.0", "2.6.0"]) arrive(version);
    expect(fake.notices.map((n) => n.opts.title)).toEqual(["Markbase 2.3.0 is ready", "Markbase 2.4.0 is ready"]);
    expect(u.waiting()).toBe("2.6.0");
  });

  it("a newer release that fails to download leaves the one waiting; one that fails to unpack is tried again", async () => {
    updater.downloadUpdate = vi.fn(async () => Promise.reject(new Error("offline")));
    const { u, log } = start();
    arrive("2.3.0");
    updater.emit("update-available", { version: "2.4.0" });
    updater.emit("error", new Error("offline"));
    await answered();
    expect(log).toHaveBeenCalledWith("updater: download failed: offline");
    expect(u.state()).toEqual({ kind: "ready", version: "2.3.0" });

    updater.emit("update-downloaded", { version: "2.4.0" });
    updater.emit("error", new Error("disk full"));
    // Squirrel deleted 2.3.0 to make room, so it is not offered.
    expect(u.waiting()).toBeNull();
    expect(u.state()).toEqual({ kind: "error", message: "disk full" });
    u.check(false);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
  });

  it("Restart Now answered while a newer one is being unpacked waits for it", async () => {
    const { u, beforeRestart } = start();
    arrive("2.3.0");
    u.restart();
    updater.emit("update-downloaded", { version: "2.4.0" });
    await answered();
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
    squirrel.emit("update-downloaded");
    expect(beforeRestart).toHaveBeenCalledTimes(1);
    expect(updater.quitAndInstall).toHaveBeenCalledTimes(1);
  });

  it("restarts only when the person says Restart Now", async () => {
    const { u, beforeRestart } = start();
    arrive("2.3.0");
    fake.answer = 1;
    fake.notices[0].handlers.get("click")?.();
    await answered();
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
    fake.answer = 0;
    u.restart();
    await answered();
    expect(fake.showMessageBox).toHaveBeenLastCalledWith(expect.objectContaining({ message: "Restart to update to Markbase 2.3.0?", buttons: ["Restart Now", "Later"] }));
    expect(beforeRestart).toHaveBeenCalled();
    expect(updater.quitAndInstall).toHaveBeenCalled();
  });

  it("the menu's restart does nothing until an update is ready", () => {
    const { u } = start();
    u.restart();
    expect(fake.showMessageBox).not.toHaveBeenCalled();
  });

  it("without notifications, the menu item is the way to restart", () => {
    fake.supported = false;
    const { u } = start();
    arrive("2.3.0");
    expect(fake.notices).toHaveLength(0);
    expect(u.menuItem()?.action).toBe("restart");
  });

  it("an error: says it to a manual check, keeps a ready update ready", () => {
    const { u, log } = start();
    u.check(true);
    updater.emit("error", new Error("404"));
    expect(u.state()).toEqual({ kind: "error", message: "404" });
    expect(log).toHaveBeenCalledWith("updater error: 404");
    expect(fake.showMessageBox).toHaveBeenCalledWith(expect.objectContaining({ message: "Couldn't check for updates", detail: "404" }));
    expect(u.menuItem()?.action).toBe("check");
    updater.emit("error", new Error("again"));
    expect(fake.showMessageBox).toHaveBeenCalledTimes(1);

    arrive("2.3.0");
    updater.emit("error", new Error("later"));
    expect(u.state()).toEqual({ kind: "ready", version: "2.3.0" });
  });
});

describe("updateMenuEntries", () => {
  it("is empty with no updater, or one that is off", () => {
    expect(updateMenuEntries(null)).toEqual([]);
    fake.isPackaged = false;
    expect(updateMenuEntries(start().u)).toEqual([]);
  });

  it("checks from 'Check for Updates…', asks to restart from 'Restart to Update', and does nothing while busy", async () => {
    const { u } = start();
    const [check] = updateMenuEntries(u);
    expect(check).toMatchObject({ label: "Check for Updates…", enabled: true });
    (check.click as () => void)();
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);

    updater.emit("checking-for-update");
    const [busy] = updateMenuEntries(u);
    expect(busy.enabled).toBe(false);
    (busy.click as () => void)();
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);

    arrive("2.3.0");
    const [restart] = updateMenuEntries(u);
    (restart.click as () => void)();
    await Promise.resolve();
    expect(fake.showMessageBox).toHaveBeenLastCalledWith(expect.objectContaining({ message: "Restart to update to Markbase 2.3.0?" }));
  });
});
