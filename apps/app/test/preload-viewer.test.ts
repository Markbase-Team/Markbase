import { beforeAll, describe, expect, it, vi } from "vitest";
import type { ViewerBridge } from "../src/preload";

// The file window's bridge: the ways out of a read macOS refused. None takes
// a path — main reads the window's own file, or the one the Open dialog gave.

const invoke = vi.fn(async (_channel: string, _arg?: object) => "answer");
const send = vi.fn();
const exposed = new Map<string, ViewerBridge | string>();

vi.mock("electron", () => ({
  contextBridge: {
    exposeInMainWorld: (key: string, value: ViewerBridge | string) => exposed.set(key, value),
  },
  ipcRenderer: {
    invoke: (channel: string, arg?: object) => invoke(channel, arg),
    send: (channel: string, arg?: object) => send(channel, arg),
    on: () => {},
    removeListener: () => {},
  },
}));

let bridge: ViewerBridge;
beforeAll(async () => {
  process.argv.push("--markbase-window=viewer");
  await import("../src/preload");
  bridge = exposed.get("markbase") as ViewerBridge;
});

describe("the viewer bridge's refused-read calls", () => {
  it("retries, chooses, and opens the privacy pane, each on its own channel", async () => {
    expect(await bridge.file.retry()).toBe("answer");
    expect(invoke).toHaveBeenLastCalledWith("markbase:local-file-retry", undefined);
    expect(await bridge.file.choose()).toBe("answer");
    expect(invoke).toHaveBeenLastCalledWith("markbase:local-file-choose", undefined);
    bridge.file.openPrivacySettings();
    expect(send).toHaveBeenLastCalledWith("markbase:open-privacy-settings", undefined);
  });
});
