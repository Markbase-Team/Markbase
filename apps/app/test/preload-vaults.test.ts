import { beforeAll, describe, expect, it, vi } from "vitest";
import type { DashboardBridge } from "../src/preload";

// The vault calls the dashboard's bridge sends over IPC: the ones the
// in-window onboarding and vault picker use. Electron is a fake: invoke
// records the channel and argument, `on` keeps the listener to fire.

type Listener = (event: object, payload?: string) => void;
const invoke = vi.fn(async (_channel: string, _arg?: object) => "answer");
const listeners = new Map<string, Listener>();
const exposed = new Map<string, DashboardBridge | string>();

vi.mock("electron", () => ({
  contextBridge: {
    exposeInMainWorld: (key: string, value: DashboardBridge | string) => exposed.set(key, value),
  },
  ipcRenderer: {
    invoke: (channel: string, arg?: object) => invoke(channel, arg),
    on: (channel: string, listener: Listener) => listeners.set(channel, listener),
    removeListener: (channel: string) => listeners.delete(channel),
  },
  // A pasted screenshot is on no disk.
  webUtils: { getPathForFile: (file: File) => (file.name === "pasted.png" ? "" : `/Users/jo/${file.name}`) },
}));

let bridge: DashboardBridge;
beforeAll(async () => {
  process.argv.push("--markbase-window=dashboard");
  await import("../src/preload");
  bridge = exposed.get("markbase") as DashboardBridge;
});

it("hands main the files of a message by their path, or their bytes when they have none", async () => {
  const files = ["Plan.pdf", "pasted.png"].map((name) => ({ name, kind: "file" as const, looks: [], preview: "data:", file: new File(["abc"], name) }));
  await bridge.agent.chat.start("s", { prompt: "Hi", message: "Hi", vaultId: "v1", files });
  expect(invoke).toHaveBeenLastCalledWith("agent-chat:start", {
    sessionId: "s",
    prompt: "Hi",
    message: "Hi",
    vaultId: "v1",
    files: [
      { name: "Plan.pdf", kind: "file", looks: [], from: "/Users/jo/Plan.pdf" },
      { name: "pasted.png", kind: "file", looks: [], bytes: new Uint8Array([97, 98, 99]) },
    ],
  });
});

describe("the dashboard bridge's vault calls", () => {
  it("mounts with the folder and the window's consent to a big folder", async () => {
    await bridge.vaults.mount("v1", "Work", true, "/d", true);
    expect(invoke).toHaveBeenLastCalledWith("markbase:mount-vault", {
      vaultId: "v1",
      name: "Work",
      isFirstVault: true,
      dir: "/d",
      adopt: true,
    });
  });

  it("checks a folder for an existing vault", async () => {
    await bridge.vaults.checkFolder("Work", "/d", "v1");
    expect(invoke).toHaveBeenLastCalledWith("markbase:check-folder", { name: "Work", dir: "/d", vaultId: "v1" });
  });

  it("asks and records the first-mount offer", async () => {
    expect(await bridge.vaults.firstMountOffered()).toBe("answer");
    expect(invoke).toHaveBeenLastCalledWith("markbase:first-mount-offered", undefined);
    await bridge.vaults.markFirstMountOffered();
    expect(invoke).toHaveBeenLastCalledWith("markbase:mark-first-mount-offered", undefined);
  });

  it("hears the menu's Mount a Vault request until unsubscribed", () => {
    const cb = vi.fn();
    const off = bridge.vaults.onMountRequest(cb);
    listeners.get("markbase:mount-request")?.({});
    expect(cb).toHaveBeenCalledTimes(1);
    off();
    expect(listeners.has("markbase:mount-request")).toBe(false);
  });
});
