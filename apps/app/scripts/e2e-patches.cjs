// Loaded with --require into the desktop app's main process by
// scripts/e2e-main-coverage.mjs, before the app's own code. Replaces what
// would show on screen or leave the app, and records it for the run to check:
// native message boxes (the run fails on any), the folder picker (answered
// from a queue), links handed to macOS, the tray menu, a menu popped at the
// pointer (answered from a queue by item index: an index picks that item, an
// empty queue closes it with no pick). MARKBASE_E2E_FAIL_SWEEP
// makes the vault-folder sweep of ~/Markbase fail, for its error handler.
//
// Electron's own `electron` module does not exist yet when a --require module
// runs, so the patches go on the first time the app requires it.
const Module = require("module");
const fs = require("fs");

const e2e = { boxes: [], opened: [], paths: [], picks: [], trayClick: null, trayMenu: null, menus: [], menuPicks: [] };
globalThis.__e2e = e2e;

let patched = false;
const load = Module.prototype.require;
Module.prototype.require = function (id) {
  const exported = load.apply(this, arguments);
  if (id === "electron" && !patched && exported && exported.dialog) {
    patched = true;
    patch(exported);
  }
  return exported;
};

function patch({ app, dialog, shell, Tray, Menu }) {

dialog.showMessageBox = async (...args) => {
  e2e.boxes.push(args[args.length - 1].message);
  return { response: 1 };
};
dialog.showMessageBoxSync = (...args) => {
  e2e.boxes.push(args[args.length - 1].message);
  return 1;
};
dialog.showOpenDialog = async () => {
  const picked = e2e.picks.shift();
  return picked ? { canceled: false, filePaths: [picked] } : { canceled: true, filePaths: [] };
};
shell.openExternal = async (url) => {
  e2e.opened.push(url);
};
shell.openPath = async (path) => {
  e2e.paths.push(path);
  return "";
};

const on = Tray.prototype.on;
Tray.prototype.on = function (event, cb) {
  if (event === "click") e2e.trayClick = cb;
  return on.call(this, event, cb);
};
Tray.prototype.popUpContextMenu = function (menu) {
  e2e.trayMenu = menu.items.map((i) => i.label);
};
Menu.prototype.popup = function (options) {
  e2e.menus.push(this.items.map((i) => i.label));
  const pick = e2e.menuPicks.shift();
  if (typeof pick === "number") this.items[pick].click();
  if (options && options.callback) options.callback();
};

// For the run to drive what only the main process reaches.
e2e.app = app;
e2e.electron = { app, dialog, shell, Tray };
}

// A folder that cannot be made, for the mount's error path.
const mkdir = fs.mkdirSync;
fs.mkdirSync = function (path, ...rest) {
  if (String(path).includes("E2E-CANNOT-MAKE")) throw new Error("e2e: read-only");
  return mkdir.call(this, path, ...rest);
};

const readdir = fs.readdirSync;
fs.readdirSync = function (path, ...rest) {
  if (process.env.MARKBASE_E2E_FAIL_SWEEP === "1" && String(path).endsWith("/Markbase")) {
    throw new Error("e2e: sweep fails");
  }
  return readdir.call(this, path, ...rest);
};

