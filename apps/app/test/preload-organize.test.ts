import { beforeAll, describe, expect, it, vi } from "vitest";
import type { OrganizeBridge } from "../src/preload";

// The organize window's bridge: one channel per button, nothing else.

const invoke = vi.fn(async (_channel: string) => "answer");
const exposed = new Map<string, OrganizeBridge | string>();

vi.mock("electron", () => ({
  contextBridge: { exposeInMainWorld: (key: string, value: OrganizeBridge | string) => exposed.set(key, value) },
  ipcRenderer: { invoke: (channel: string) => invoke(channel), send: () => {}, on: () => {}, removeListener: () => {} },
}));

let bridge: OrganizeBridge;
beforeAll(async () => {
  process.argv.push("--markbase-window=organize");
  await import("../src/preload");
  bridge = exposed.get("markbase") as OrganizeBridge;
});

describe("the organize window's bridge", () => {
  it("is the organize kind, with each button on its own channel", async () => {
    expect(bridge.kind).toBe("organize");
    const calls: [() => Promise<unknown>, string][] = [
      [bridge.organize.offer, "organize:offer"],
      [bridge.organize.run, "organize:run"],
      [bridge.organize.dismiss, "organize:dismiss"],
      [bridge.organize.mute, "organize:mute"],
      [bridge.organize.openApp, "organize:open-app"],
      [bridge.organize.close, "organize:close"],
    ];
    for (const [fn, channel] of calls) {
      expect(await fn()).toBe("answer");
      expect(invoke).toHaveBeenLastCalledWith(channel);
    }
  });
});
