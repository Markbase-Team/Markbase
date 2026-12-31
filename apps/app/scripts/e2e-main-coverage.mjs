#!/usr/bin/env node
// End-to-end coverage of the desktop's main process.
//
// main.ts is the Electron entry point: it wires IPC, menus, the tray and the
// updater to the modules the unit tests cover, and none of that runs outside
// Electron. This runs the real app, against the LOCAL stack and dev server,
// with V8 coverage on, drives every path the onboarding and the vault picker
// added, and maps the coverage back to src/ through the build's source map.
//
// It also asserts what the change promises: no native message box during any
// of it (every dialog.showMessageBox is recorded; the run fails on one), and
// nothing handed to macOS except what the window asked to open.
//
//   (start the local stack and `web-local-supabase` on :3002 first)
//   MARKBASE_COVERAGE=1 npm run build
//   APP_URL=http://localhost:3002 \
//   SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=<local service key> \
//     node scripts/e2e-main-coverage.mjs
//
// Writes coverage-e2e/coverage-final.json; pass it to
// scripts/changed-coverage.mjs with the unit-test reports. Three runs, each in
// a throwaway HOME / MARKBASE_HOME / user-data folder, so the installed app,
// ~/Markbase and the real settings are never touched:
//   1. a new account on a new Mac: create a vault, start with an empty page, connect,
//      mount a second vault from the app menu, every external-link route,
//      the tray menu, then quit;
//   2. the same account on another new Mac: the "keep a vault as files" step;
//   3. signed in at launch, with the vault-folder sweep failing (its handler);
//      then a .md file handed over by Finder — one that reads, and one the
//      system refuses, with every way out of that the file window offers;
//   4. the organize toast (step 7 of docs/agent-activation-plan.md): an offer
//      an agent's write hook left, Organize (a repo folder becomes a vault, a
//      loose note moves into the vault behind a link), Open, closing it twice
//      for a folder (no more offers there), and the repair of a link a tool
//      replaced.
// Native windows that would show on screen (the folder picker, the tray
// menu, macOS opening a link) are replaced from the main process's debugger
// before the app starts.

import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import libCoverage from "istanbul-lib-coverage";
import v8toIstanbul from "v8-to-istanbul";

const here = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(here, "..");
const electron = resolve(appDir, "../../node_modules/electron/dist/Electron.app/Contents/MacOS/Electron");
const APP_URL = process.env.APP_URL ?? "http://localhost:3002";
const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SERVICE_KEY || !/localhost|127\.0\.0\.1/.test(APP_URL + SUPABASE_URL)) {
  console.error("Needs the LOCAL stack: APP_URL and SUPABASE_URL on localhost, and SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn, ms = 30_000) {
  const end = Date.now() + ms;
  for (;;) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {}
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(250);
  }
}

/** A DevTools Protocol connection. */
async function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((r, j) => {
    ws.addEventListener("open", r, { once: true });
    ws.addEventListener("error", j, { once: true });
  });
  let id = 0;
  const waiting = new Map();
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    if (m.id && waiting.has(m.id)) {
      waiting.get(m.id)(m);
      waiting.delete(m.id);
    }
  });
  const call = (method, params = {}) =>
    new Promise((r) => {
      const my = ++id;
      waiting.set(my, r);
      ws.send(JSON.stringify({ id: my, method, params }));
    });
  const evaluate = async (expression, opts = {}) => {
    const m = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, ...opts });
    if (m.result?.exceptionDetails) throw new Error(`${expression.slice(0, 80)}: ${m.result.exceptionDetails.exception?.description}`);
    return m.result?.result?.value;
  };
  return { call, evaluate, close: () => ws.close() };
}

const listTargets = (port) => fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());

// Replaces what would show on screen, and records what would have. Loaded
// with --require before the app's own code (scripts/e2e-patches.cjs).
const PATCHES = join(here, "e2e-patches.cjs");

/** Another app on the debugging ports would answer in its place. */
async function portsFree() {
  for (const port of [9333, 9339]) {
    const answered = await fetch(`http://127.0.0.1:${port}/json/version`).then(
      () => true,
      () => false
    );
    if (answered) throw new Error(`port ${port} is in use: close the app holding it (another Electron?) and run again`);
  }
}

async function launch(sandbox, covDir, { failSweep }) {
  await portsFree();
  const child = spawn(electron, [appDir, "--inspect=9339", "--remote-debugging-port=9333"], {
    env: {
      ...process.env,
      NODE_OPTIONS: `--require ${PATCHES}`,
      MARKBASE_E2E_FAIL_SWEEP: failSweep ? "1" : "",
      HOME: sandbox.home,
      MARKBASE_HOME: sandbox.mbhome,
      MARKBASE_USER_DATA: sandbox.userData,
      MARKBASE_TICKETS: "off",
      APP_URL,
      NODE_V8_COVERAGE: covDir,
    },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  let output = "";
  child.stdout.on("data", (d) => (output += d));
  child.stderr.on("data", (d) => (output += d));
  const exited = new Promise((r) => child.on("exit", r));
  current = child;

  const [mainTarget] = await until("the main process's debugger", () => listTargets(9339).then((t) => t.length && t));
  const main = await cdp(mainTarget.webSocketDebuggerUrl);
  await main.call("Runtime.enable");
  await until("the patches", () => main.evaluate("globalThis.__e2e?.app !== undefined"));
  // By URL, or by title: the file windows all share one URL and are told
  // apart by the file they are named after.
  const page = async (match) => {
    const t = await until(`a page at ${match}`, () =>
      listTargets(9333).then((ts) => ts.find((x) => x.type === "page" && (x.url.includes(match) || x.title === match)))
    );
    return cdp(t.webSocketDebuggerUrl);
  };
  return { child, main, page, exited, output: () => output };
}

async function quit(run) {
  await run.main.evaluate(`globalThis.__e2e.app.quit()`).catch(() => {});
  await Promise.race([run.exited, sleep(15_000).then(() => run.child.kill("SIGKILL"))]);
}

function sandbox(root, name) {
  const s = { home: join(root, name, "home"), mbhome: join(root, name, "mbhome"), userData: join(root, name, "userdata") };
  Object.values(s).forEach((d) => mkdirSync(d, { recursive: true }));
  return s;
}

async function admin(path, body) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/admin/${path}`, {
    method: "POST",
    headers: { apikey: SERVICE_KEY, authorization: `Bearer ${SERVICE_KEY}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`admin ${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

async function signIn(run, email, password) {
  // The app's own sign-in: /login on its way back to the app (cli-auth), not
  // the bare /login it may show first.
  const login = await run.page("/login?next=%2Fcli-auth");
  // Hydrated, not just rendered: a click before React attaches submits the
  // form as a plain GET.
  await until("the sign-in form", () =>
    login.evaluate(`(() => {
      const el = document.querySelector("input[type=password]");
      return !!el && Object.keys(el).some((k) => k.startsWith("__reactProps"));
    })()`)
  );
  await login.evaluate(`(() => {
    const set = (el, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, v); el.dispatchEvent(new Event("input", { bubbles: true })); };
    set(document.querySelector("input[type=email]"), ${JSON.stringify(email)});
    set(document.querySelector("input[type=password]"), ${JSON.stringify(password)});
    document.querySelector("button[type=submit]").click();
  })()`);
  login.close();
  return run.page("markbase://app/dashboard");
}

const dialogText = `[...document.querySelectorAll("[role=dialog]")].map((d) => d.innerText).join("\\n---\\n")`;
const click = (text) => `(() => {
  const b = [...document.querySelectorAll("[role=dialog] button")].find((x) => x.innerText.trim().startsWith(${JSON.stringify(text)}));
  if (!b) throw new Error("no button " + ${JSON.stringify(text)});
  b.click();
  return true;
})()`;
const waitDialog = (app, text) => until(`a dialog saying ${text}`, async () => (await app.evaluate(dialogText)).includes(text));

const checks = [];
/** The app being driven, so a failure never leaves it running. */
let current = null;
const check = (ok, what) => {
  checks.push({ ok, what });
  if (!ok) console.error(`FAIL: ${what}`);
};

const root = mkdtempSync(join(tmpdir(), "markbase-e2e-"));
const covDir = join(root, "v8");
mkdirSync(covDir);
const email = `e2e-${Date.now()}@example.com`;
const password = `e2e-${Math.random().toString(36).slice(2)}-${Date.now()}`;

try {
  await admin("users", { email, password, email_confirm: true });

  // ---- 1. A new account on a new Mac -------------------------------------
  const mac1 = sandbox(root, "mac1");
  // There for the sweep at sign-in to fail on (its error handler).
  mkdirSync(join(mac1.home, "Markbase"));
  let run = await launch(mac1, covDir, { failSweep: true });
  let app = await signIn(run, email, password);
  await waitDialog(app, "Create your first vault");
  await app.evaluate(click("Create vault"));
  await until("the first screen", () => app.evaluate(`document.body.innerText.includes("What are you working on?")`));
  check(readdirSync(join(mac1.home, "Markbase")).includes("My Vault"), "the first vault got ~/Markbase/My Vault");
  await app.evaluate(`[...document.querySelectorAll("button")].find((b) => b.innerText === "Start with an empty page").click()`);
  await until("the empty page", () => app.evaluate(`!!document.querySelector(".ProseMirror")`));
  await app.evaluate(`document.querySelector('a[href$="/dashboard/documents/connections"]').click()`);
  await until("Connections", () => app.evaluate(`!!document.querySelector('[aria-label="Connect Cursor"]')`));
  await app.evaluate(`document.querySelector('[aria-label="Connect Cursor"]').click()`);
  await until("Cursor's steps", () => app.evaluate(`!!document.querySelector("[role=dialog]")`));
  await app.evaluate(`[...document.querySelectorAll("[role=dialog] button, [role=dialog] a")].find((b) => /cursor/i.test(b.innerText)).click()`);
  await until("Cursor's link handed to macOS", () => run.main.evaluate(`globalThis.__e2e.opened.some((u) => u.startsWith("cursor://"))`));

  // The opener step: a development build has nothing to offer (it is not the
  // app macOS knows), and the record of the step's answer is this Mac's.
  check((await app.evaluate(`window.markbase.defaultOpener.status()`)) === "skip", "a development build has no opener step");
  await app.evaluate(`window.markbase.defaultOpener.markAnswered()`);
  check(
    Boolean(JSON.parse(readFileSync(join(mac1.userData, "settings.json"), "utf8")).openerStepAnsweredAt),
    "the opener step's answer is recorded for this Mac"
  );

  // Every route a link can take out of the window.
  await app.evaluate(`(() => {
    window.markbase.openExternal("https://example.com/e2e");
    window.markbase.openExternal("file:///nonexistent/e2e.pdf");
    window.markbase.openExternal("mailto:e2e@example.com");
  })()`);
  await until("the web link opened", () => run.main.evaluate(`globalThis.__e2e.opened.includes("https://example.com/e2e")`));
  check(!(await run.main.evaluate(`globalThis.__e2e.opened.some((u) => u.startsWith("mailto:"))`)), "mailto: is not handed out");

  // A page the renderer asks for that is not there.
  check((await app.evaluate(`fetch("markbase://app/nope.html").then((r) => r.status)`)) === 404, "a missing page is a 404");

  // The folder picker on its own: a folder another vault holds is refused, in words.
  await run.main.evaluate(`globalThis.__e2e.picks.push(${JSON.stringify(join(mac1.home, "Markbase", "My Vault"))})`);
  const refused = await app.evaluate(`window.markbase.vaults.chooseFolder("Other", false)`);
  check(typeof refused?.refused === "string" && refused.refused.length > 0, "a taken folder is refused with a reason");
  await run.main.evaluate(`globalThis.__e2e.picks.push(${JSON.stringify(join(mac1.home, "Elsewhere"))})`);
  check((await app.evaluate(`window.markbase.vaults.chooseFolder("Other", false)`))?.dir?.endsWith("/Elsewhere"), "a free folder is picked");

  // A folder that cannot be made: said, not thrown.
  const cannot = await app.evaluate(
    `window.markbase.vaults.mount("v-none", "Nope", false, ${JSON.stringify(join(mac1.home, "E2E-CANNOT-MAKE", "Nope"))})`
  );
  check(cannot?.ok === false && /Couldn't create .*e2e: read-only/.test(cannot.error), "a folder that cannot be made is reported");

  // A second vault, mounted from the app menu's "Mount a Vault…".
  await app.evaluate(`window.markbase.api({ path: "/api/v1/vaults", method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Second" }) })`);
  await app.evaluate(`location.reload()`);
  app.close();
  app = await run.page("markbase://app/dashboard");
  await until("the vault list", () => app.evaluate(`document.body.innerText.includes("My Vault")`));
  await run.main.evaluate(`(() => {
    const { Menu } = process.mainModule.require("electron");
    const vaults = Menu.getApplicationMenu().items.find((i) => i.label === "Vaults");
    vaults.submenu.items.find((i) => i.label === "Mount a Vault…").click();
  })()`);
  await waitDialog(app, "Keep “Second” as files on this Mac");
  await until("the folder check", () => app.evaluate(`document.querySelector("[role=dialog]").innerText.includes("Second")`));
  await app.evaluate(click("Sync to this Mac"));
  await until("Second mounted", () => readdirSync(join(mac1.home, "Markbase")).includes("Second"));

  // The tray menu, built when its icon is clicked.
  await run.main.evaluate(`globalThis.__e2e.trayClick()`);
  check((await run.main.evaluate(`globalThis.__e2e.trayMenu`))?.includes("Quit Markbase"), "the tray menu builds");

  check((await run.main.evaluate(`globalThis.__e2e.boxes`)).length === 0, "no native message box in run 1");
  app.close();
  await quit(run);

  // ---- 2. The same account on another new Mac: keep a vault as files ------
  const mac2 = sandbox(root, "mac2");
  run = await launch(mac2, covDir, { failSweep: false });
  app = await signIn(run, email, password);
  await waitDialog(app, "Keep your documents as files on this Mac");
  await until("the folder check", () => app.evaluate(`document.querySelector("[role=dialog]").innerText.includes("Markbase/")`));
  await app.evaluate(click("Sync to this Mac"));
  await until("a vault mounted on mac2", () => readdirSync(join(mac2.home, "Markbase")).length > 0);
  check(JSON.parse(readFileSync(join(mac2.userData, "settings.json"), "utf8")).firstMountPromptedAt, "the offer is recorded for this Mac");
  check((await run.main.evaluate(`globalThis.__e2e.boxes`)).length === 0, "no native message box in run 2");
  app.close();
  await quit(run);

  // ---- 3. Signed in at launch, with the folder sweep failing ---------------
  run = await launch(mac2, covDir, { failSweep: true });
  app = await run.page("markbase://app/dashboard");
  await until("the sweep's failure logged", () =>
    readFileSync(join(mac2.userData, "vault.log"), "utf8").includes("couldn't reclaim vault folders: e2e: sweep fails")
  );
  check(true, "a failed sweep is logged, not thrown");
  app.close();

  // A .md file from Finder opens in its own window. `open-file` is how macOS
  // hands one over; emitting it is what a double-click does to the process.
  const openFile = (path) =>
    run.main.evaluate(`globalThis.__e2e.app.emit("open-file", { preventDefault() {} }, ${JSON.stringify(path)})`);
  const readable = join(mac2.home, "notes.md");
  writeFileSync(readable, "# From Finder\n\nE2E file window.\n");
  await openFile(readable);
  let viewer = await run.page("notes.md");
  await until("the file's text", () => viewer.evaluate(`document.body.innerText.includes("E2E file window")`));
  check((await viewer.evaluate(`document.title`)) === "notes.md", "the file window is titled after its file");
  // Written by something else while the window is open: the window hears it.
  writeFileSync(readable, "# From Finder\n\nChanged on disk.\n");
  await until("the change on disk", () => viewer.evaluate(`document.body.innerText.includes("Changed on disk")`));
  check(true, "an edit made outside the window shows up in it");
  viewer.close();

  // A file the system refuses to read (here: a mode of 000; on a Mac in real
  // life, a file inside another app's data). The window says so and offers
  // the ways out: System Settings, a retry, the Open dialog.
  const locked = join(mac2.home, "locked.md");
  writeFileSync(locked, "secret");
  chmodSync(locked, 0o000);
  await openFile(locked);
  viewer = await run.page("locked.md");
  const viewerText = () => viewer.evaluate(`document.body.innerText`);
  await until("the refused read", async () => (await viewerText()).includes("didn't let Markbase read this file"));
  const press = (label) => viewer.evaluate(`(() => {
    const b = [...document.querySelectorAll("button")].find((x) => x.innerText.trim() === ${JSON.stringify(label)});
    if (!b) throw new Error("no button " + ${JSON.stringify(label)});
    b.click();
    return true;
  })()`);
  await press("Open System Settings");
  await until("System Settings handed to macOS", () =>
    run.main.evaluate(`globalThis.__e2e.opened.some((u) => u.startsWith("x-apple.systempreferences:"))`)
  );
  await press("Try again");
  await until("the retry refused again", async () => (await viewerText()).includes("still won't let Markbase read it"));
  // The Open dialog dismissed: nothing changes.
  await press("Choose the file…");
  await sleep(300);
  check((await viewerText()).includes("didn't let Markbase read this file"), "a dismissed Open dialog leaves the window as it was");
  // A file picked in the Open dialog takes the window over.
  await run.main.evaluate(`globalThis.__e2e.picks.push(${JSON.stringify(readable)})`);
  await press("Choose the file…");
  await until("the chosen file's text", async () => (await viewerText()).includes("Changed on disk"));
  check((await viewer.evaluate(`document.title`)) === "notes.md", "the window is now the chosen file's");
  check((await run.main.evaluate(`globalThis.__e2e.boxes`)).length === 0, "no native message box in run 3");
  viewer.close();
  await quit(run);

  // ---- 4. The organize window -----------------------------------------------
  // What an agent's write hook (`markbase write-audit`) leaves: an offer for the
  // notes it wrote outside every vault. The app shows an offer once its `at` is
  // a few seconds old (OFFER_SETTLE_MS), so these are dated a little back.
  const repo = join(mac2.home, "repo");
  mkdirSync(join(repo, "docs"), { recursive: true });
  const spec = join(repo, "docs", "spec.md");
  const plan = join(repo, "PLAN.md");
  const body = "# Note\n\n" + "Written by an agent. ".repeat(30) + "\n";
  writeFileSync(spec, body);
  spawnSync("git", ["init", "-q"], { cwd: repo });
  spawnSync("git", ["add", "docs/spec.md"], { cwd: repo });
  spawnSync("git", ["-c", "user.email=e2e@example.com", "-c", "user.name=e2e", "commit", "-qm", "spec"], { cwd: repo });
  writeFileSync(plan, body);
  const organizeDir = join(mac2.mbhome, "organize");
  mkdirSync(organizeDir, { recursive: true });
  const leaveOffer = (files) =>
    writeFileSync(join(organizeDir, "offer.json"), JSON.stringify({ agent: "claude", files, at: new Date(Date.now() - 10_000).toISOString() }));
  const pressIn = (win, id) => win.evaluate(`document.getElementById(${JSON.stringify(id)}).click(), true`);

  run = await launch(mac2, covDir, { failSweep: false });
  app = await run.page("markbase://app/dashboard");
  leaveOffer([spec, plan]);
  let pop = await run.page("organize.html");
  await until("the offer shown", async () => (await pop.evaluate(`document.getElementById("text").textContent`)) === "Claude wrote 2 notes");
  check(true, "the organize toast shows the offer");
  // Under Move, the vault loose notes move into: the account's one vault here. Its
  // name opens a menu; a pick there is kept at once, a close without one changes nothing.
  await until("the picker shown", () => pop.evaluate(`!document.getElementById("vault").hidden`));
  const vaultName = JSON.parse(readFileSync(join(mac2.mbhome, "config.json"), "utf8")).vaults[0].name;
  check((await pop.evaluate(`document.getElementById("vault").textContent`)) === `to ${vaultName}`, "the toast names the vault to move into");
  // No state file yet is no pick yet.
  const targetVault = () => (existsSync(join(organizeDir, "state.json")) ? JSON.parse(readFileSync(join(organizeDir, "state.json"), "utf8")).targetVault ?? null : null);
  await pressIn(pop, "vault");
  await until("the menu closed with no pick", async () => (await run.main.evaluate(`globalThis.__e2e.menus.length`)) === 1);
  check(targetVault() === null, "closing the vault menu without a pick keeps the default");
  await run.main.evaluate(`globalThis.__e2e.menuPicks.push(0)`);
  await pressIn(pop, "vault");
  await until("the pick kept", () => targetVault() !== null);
  const menus = await run.main.evaluate(`globalThis.__e2e.menus`);
  check(menus.length === 2 && menus[1].length === 1 && menus[1][0] === vaultName, `the vault menu lists the account's vaults here (saw: ${JSON.stringify(menus)})`);
  await pressIn(pop, "act");
  await until("organized", () => pop.evaluate(`document.getElementById("act").textContent === "Open"`));
  check((await pop.evaluate(`document.getElementById("text").textContent`)) === "2 notes moved to Markbase", "the toast says what it did");
  check((await pop.evaluate(`document.getElementById("sub").textContent`)) === "spec.md, PLAN.md", "the toast names the files");
  check(lstatSync(plan).isSymbolicLink(), "the loose note is a link into the vault");
  check(
    JSON.parse(readFileSync(join(mac2.mbhome, "config.json"), "utf8")).vaults.some((v) => v.dir === realpathSync(join(repo, "docs"))),
    "the repo's docs folder is a vault where it is"
  );
  await until("the vault's files written", () => readdirSync(join(repo, "docs")).includes(".markbaseignore"));
  const gitStatus = spawnSync("git", ["status", "--porcelain"], { cwd: repo, encoding: "utf8" }).stdout.trim();
  check(gitStatus === "?? PLAN.md", `git sees only the loose note's link (saw: ${JSON.stringify(gitStatus)})`);
  const before = await app.evaluate(`location.href`);
  await pressIn(pop, "act");
  // Open shows the first moved note as its document once the vault knows it.
  await until("the moved note opened", async () => {
    const href = await app.evaluate(`location.href`).catch(() => before);
    return href !== before && !href.endsWith("/dashboard");
  });
  check(true, "Open shows the moved note");
  pop.close();

  // Closing the toast twice in a row for a folder: no more offers for it for a day.
  const loose = join(mac2.home, "scratch", "ideas.md");
  mkdirSync(join(mac2.home, "scratch"), { recursive: true });
  writeFileSync(loose, body);
  for (let i = 0; i < 2; i++) {
    leaveOffer([loose]);
    pop = await run.page("organize.html");
    await until("the offer shown", () => pop.evaluate(`document.getElementById("text").textContent.startsWith("Claude wrote 1")`));
    await pressIn(pop, "close");
    await until("the offer gone", () => !readdirSync(organizeDir).includes("offer.json"));
    pop.close();
  }
  check(
    Date.parse(JSON.parse(readFileSync(join(organizeDir, "state.json"), "utf8")).quietFolders[join(mac2.home, "scratch")]) > Date.now(),
    "a folder closed twice in a row is quiet for a day"
  );

  // A tool that saves by renaming over the link: the reconcile pass puts it back.
  unlinkSync(plan);
  writeFileSync(plan, body + "Saved by renaming over the link.\n");
  await until("the link put back", () => lstatSync(plan).isSymbolicLink(), 45_000);
  check(true, "a link replaced by a plain file is repaired");
  check((await run.main.evaluate(`globalThis.__e2e.boxes`)).length === 0, "no native message box in run 4");
  app.close();
  await quit(run);
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  // The whole process group: Electron's helpers too.
  if (current && current.exitCode === null) {
    try {
      process.kill(-current.pid, "SIGKILL");
    } catch {}
  }
  // V8 writes one file per process; keep the main process's (the one that
  // ran dist/main.js) and map it to src/ through the source map.
  const map = libCoverage.createCoverageMap({});
  const mainJs = join(appDir, "dist", "main.js");
  for (const f of readdirSync(covDir)) {
    const data = JSON.parse(readFileSync(join(covDir, f), "utf8"));
    for (const script of data.result ?? []) {
      if (!script.url.endsWith("/dist/main.js")) continue;
      const converter = v8toIstanbul(mainJs);
      await converter.load();
      converter.applyCoverage(script.functions);
      // The bundle carries every package it inlines; this run is about the
      // app's own source.
      const mapped = converter.toIstanbul();
      for (const [file, fileCoverage] of Object.entries(mapped)) {
        if (file.includes("/apps/app/src/")) map.merge({ [file]: fileCoverage });
      }
    }
  }
  const out = join(appDir, "coverage-e2e");
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "coverage-final.json"), JSON.stringify(map.toJSON()));
  if (!process.env.MARKBASE_E2E_KEEP) rmSync(root, { recursive: true, force: true });
  else console.log(`kept ${root}`);
  const failed = checks.filter((c) => !c.ok);
  console.log(`${checks.length - failed.length}/${checks.length} checks passed; coverage-e2e/coverage-final.json written (${map.files().length} files)`);
  if (failed.length) process.exitCode = 1;
}
