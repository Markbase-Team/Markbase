// Auto-update from GitHub Releases (electron-updater + Squirrel.Mac).
//
// The app looks for a new release a little after launch and every few hours
// after that, and downloads it in the background. When it is ready the person
// is told by a notification, and the main window's banner, the app menu and the
// tray offer the restart until they take it. Releases are daily, so only the
// first two versions in a row are notified; after that the banner is enough. Nothing restarts on its own: an
// update put off is installed the next time they quit (autoInstallOnAppQuit)
// and is there on the next launch. While it waits the app keeps looking, and a
// newer release takes its place, so however long the app has been open one
// restart lands on the latest version.
//
// A notification, NOT a dialog. A dialog with no parent window takes the
// keyboard the moment it appears, so someone typing in a document who presses
// Return answers it — and "Restart Now" restarts the app under them (seen in
// testing: the dialog was answered within seconds without anyone meaning to).
// The "Restart Now / Later" question is only asked once they click the
// notification or the menu item, when it is the thing they are looking at.
//
// The feed is the latest release of Markbase-Team/Markbase — electron-builder
// writes it into the app as app-update.yml from package.json build.publish.
// Each release carries latest-mac.yml and the zip it names; Squirrel.Mac
// installs from the zip, never the DMG. See apps/app/README.md.

import { app, autoUpdater as squirrel, dialog, Notification, type MenuItemConstructorOptions } from "electron";
import { autoUpdater, type UpdateInfo } from "electron-updater";
import {
  UPDATE_CHECK_INTERVAL_MS,
  UPDATE_FIRST_CHECK_DELAY_MS,
  updateFeedOverride,
  updateMenuItem,
  type UpdateMenuItem,
  type UpdateState,
} from "./update-state";

export interface UpdaterDeps {
  log: (message: string) => void;
  /** The state changed: rebuild whatever shows it (the app menu, the banner). */
  onChange: () => void;
  /**
   * Called just before quitAndInstall. Squirrel closes every window BEFORE
   * before-quit fires, so the host must already know a quit is under way —
   * otherwise the main window's close-to-hide stops it.
   */
  beforeRestart: () => void;
}

export interface Updater {
  /** False in development builds, where there is nothing to update. */
  active: boolean;
  state: () => UpdateState;
  /** The menu item for the current state, or null when the updater is off. */
  menuItem: () => UpdateMenuItem | null;
  /**
   * The version the window's banner offers, or null for no banner. It includes
   * one still being unpacked, so the banner does not blink out while a newer
   * version replaces the one waiting; a restart asked for then waits for it.
   */
  waiting: () => string | null;
  /** Look now. `manual` answers even when there is nothing new. */
  check: (manual: boolean) => void;
  /** Ask, then quit and relaunch into the downloaded update. */
  restart: () => void;
}

/** How many versions in a row are notified before only the banner says so. */
const MAX_NOTICES = 2;

export function startUpdater(deps: UpdaterDeps): Updater {
  let state: UpdateState = { kind: "idle" };
  const set = (next: UpdateState): void => {
    state = next;
    deps.onChange();
  };

  if (!app.isPackaged) {
    return {
      active: false,
      state: () => state,
      menuItem: () => null,
      waiting: () => null,
      check: () => {},
      restart: () => {},
    };
  }

  // Downloaded from "update-available" below instead, which skips the version
  // already waiting: electron-updater would hand it to Squirrel again.
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.logger = {
    info: (m: string) => deps.log(`updater: ${m}`),
    warn: (m: string) => deps.log(`updater: ${m}`),
    error: (m: string) => deps.log(`updater error: ${m}`),
    // Few lines per update, and the only record of Squirrel's side of it.
    debug: (m: string) => deps.log(`updater: ${m}`),
  };
  const override = updateFeedOverride(process.env);
  if (override) {
    deps.log(`updater: using MARKBASE_UPDATE_URL ${override}`);
    autoUpdater.setFeedURL({ provider: "generic", url: override });
  }

  // A check the person asked for gets an answer either way; the background ones
  // stay quiet unless there is something to restart into.
  let manualCheck = false;
  // Notifications shown since launch. Quitting installs what is waiting, so a
  // launch is as long as anyone can go without updating.
  let notices = 0;
  // Held so it is not collected — a collected notification drops its click.
  let notice: Notification | null = null;
  // The version Squirrel is unpacking. It deletes the update that was waiting
  // before it unpacks the next one, so until it is done there is nothing to
  // restart into.
  let staging: string | null = null;
  // They said Restart Now while a newer version was being unpacked.
  let restartWhenReady = false;

  autoUpdater.on("checking-for-update", () => {
    if (state.kind !== "ready") set({ kind: "checking" });
  });
  autoUpdater.on("update-not-available", () => {
    if (state.kind !== "ready") set({ kind: "idle" });
    if (manualCheck) {
      manualCheck = false;
      void dialog.showMessageBox({
        type: "info",
        message: "You're up to date",
        detail: `Markbase ${app.getVersion()} is the newest version.`,
      });
    }
  });
  autoUpdater.on("update-available", (info: UpdateInfo) => {
    if (state.kind === "ready" && state.version === info.version) {
      manualCheck = false;
      return;
    }
    if (manualCheck) {
      manualCheck = false;
      // They just clicked Check for Updates, so a dialog is what they expect.
      void dialog.showMessageBox({
        type: "info",
        message: `Markbase ${info.version} is available`,
        detail: "It's downloading. You'll be told when it's ready.",
      });
    }
    // An update already waiting can still be restarted into while the newer one
    // downloads.
    if (state.kind !== "ready") set({ kind: "downloading", version: info.version, percent: 0 });
    autoUpdater.downloadUpdate().catch((err: Error) => {
      // Reported through the "error" event as well, like a failed check.
      deps.log(`updater: download failed: ${err.message}`);
    });
  });
  autoUpdater.on("download-progress", (p: { percent: number }) => {
    if (state.kind !== "downloading") return;
    // The menu is rebuilt on change; every 10% is plenty.
    if (Math.floor(p.percent / 10) === Math.floor(state.percent / 10)) {
      state = { ...state, percent: p.percent };
      return;
    }
    set({ ...state, percent: p.percent });
  });
  autoUpdater.on("update-downloaded", (info: UpdateInfo) => {
    staging = info.version;
    set({ kind: "downloading", version: info.version, percent: 100 });
  });
  squirrel.on("update-downloaded", () => {
    if (staging === null) return;
    const version = staging;
    staging = null;
    set({ kind: "ready", version });
    if (restartWhenReady) {
      restartNow();
      return;
    }
    if (notices === MAX_NOTICES || !Notification.isSupported()) return;
    notices += 1;
    // The one for the version this replaced, if it is still in Notification Center.
    notice?.close();
    notice = new Notification({
      title: `Markbase ${version} is ready`,
      body: "Click to restart and update. It also installs when you quit.",
    });
    notice.on("click", askToRestart);
    notice.show();
  });
  autoUpdater.on("error", (err: Error) => {
    deps.log(`updater error: ${err.message}`);
    staging = null;
    restartWhenReady = false;
    // A failed check or download after an update is ready leaves the update ready.
    if (state.kind !== "ready") set({ kind: "error", message: err.message });
    if (manualCheck) {
      manualCheck = false;
      void dialog.showMessageBox({
        type: "warning",
        message: "Couldn't check for updates",
        detail: err.message,
      });
    }
  });

  const check = (manual: boolean): void => {
    // Busy: a new check would only restart it. Holding an update is not busy;
    // there may be a newer one.
    if (state.kind === "checking" || state.kind === "downloading") return;
    manualCheck = manual;
    autoUpdater.checkForUpdates().catch((err: Error) => {
      // Reported through the "error" event as well; this only keeps the
      // rejection from going unhandled.
      deps.log(`updater: check failed: ${err.message}`);
    });
  };

  const restartNow = (): void => {
    deps.beforeRestart();
    autoUpdater.quitAndInstall();
  };

  // Asked only from a click (the notification, or the menu item), so the
  // person is looking at it. A file window with unsaved edits still holds the
  // quit until they are written (see openViewer in main.ts). A newer version
  // can take the waiting one's place while the question is open; the answer
  // then restarts into that one, once it is ready.
  const waiting = (): string | null => staging ?? (state.kind === "ready" ? state.version : null);
  const askToRestart = (): void => {
    const version = waiting();
    if (version === null) return;
    void dialog
      .showMessageBox({
        type: "info",
        message: `Restart to update to Markbase ${version}?`,
        detail: "Markbase will quit and open again. Or keep working: it installs the next time you quit.",
        buttons: ["Restart Now", "Later"],
        defaultId: 0,
        cancelId: 1,
      })
      .then(({ response }) => {
        if (response !== 0) return;
        if (state.kind === "ready") restartNow();
        else if (staging !== null) restartWhenReady = true;
      });
  };

  setTimeout(() => check(false), UPDATE_FIRST_CHECK_DELAY_MS);
  setInterval(() => check(false), UPDATE_CHECK_INTERVAL_MS);

  return {
    active: true,
    state: () => state,
    menuItem: () => updateMenuItem(state),
    check,
    waiting,
    // From the menu item or the banner, which offer it only with an update waiting.
    restart: askToRestart,
  };
}

/**
 * The updater's line in the app menu and the tray: "Check for Updates…", its
 * progress, or "Restart to Update" once a release has downloaded. Nothing in a
 * development build, which has no feed.
 */
export function updateMenuEntries(updater: Updater | null): MenuItemConstructorOptions[] {
  const item = updater?.menuItem();
  if (!item) return [];
  return [
    {
      label: item.label,
      enabled: item.enabled,
      click: () => {
        if (item.action === "restart") updater?.restart();
        else if (item.action === "check") updater?.check(true);
      },
    },
  ];
}
