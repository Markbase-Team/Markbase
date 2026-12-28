import { beforeAll, describe, expect, it, vi } from "vitest";
import type { DashboardBridge } from "../src/preload";

// The default-opener calls the dashboard's bridge sends over IPC: what the
// onboarding's opener step asks main. Electron is a fake that records the channel.

const invoke = vi.fn(async (_channel: string, _arg?: object) => "answer");
const exposed = new Map<string, DashboardBridge | string>();

vi.mock("electron", () => ({
  contextBridge: {
    exposeInMainWorld: (key: string, value: DashboardBridge | string) => exposed.set(key, value),
  },
  ipcRenderer: {
    invoke: (channel: string, arg?: object) => invoke(channel, arg),
    on: () => {},
    removeListener: () => {},
    send: () => {},
  },
}));

let bridge: DashboardBridge;
beforeAll(async () => {
  process.argv.push("--markbase-window=dashboard");
  await import("../src/preload");
  bridge = exposed.get("markbase") as DashboardBridge;
});

describe("the dashboard bridge's default-opener calls", () => {
  it("asks what there is to offer, records the answer, reads how it is, and accepts", async () => {
    expect(await bridge.defaultOpener.status()).toBe("answer");
    expect(invoke).toHaveBeenLastCalledWith("markbase:default-opener-status", undefined);
    await bridge.defaultOpener.markAnswered();
    expect(invoke).toHaveBeenLastCalledWith("markbase:default-opener-answered", undefined);
    expect(await bridge.defaultOpener.current()).toBe("answer");
    expect(invoke).toHaveBeenLastCalledWith("markbase:default-opener-current", undefined);
    expect(await bridge.defaultOpener.accept()).toBe("answer");
    expect(invoke).toHaveBeenLastCalledWith("markbase:default-opener-accept", undefined);
  });
});
