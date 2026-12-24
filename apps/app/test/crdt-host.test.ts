import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WebContents } from "electron";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Two windows on one document, and the cloud ahead of both. The window that
// asks is handed the snapshot as the answer; the other one is told. The asking
// window must not be told as well: it would take the edit for one it heard
// live, and give up the version its person's own typing is due.

const dir = vi.hoisted(() => ({ path: "" }));
vi.mock("electron", () => ({ app: { getPath: () => dir.path } }));

const cloud = vi.hoisted(() => ({ newer: null as Uint8Array | null }));
vi.mock("@markbase/shared/docs/crdt-api", () => ({
  bearerCrdtRequest: () => async () => new Response(),
  ApiCrdtTransport: class {
    store = {
      load: async () => new Uint8Array([1]),
      loadNewer: async () => cloud.newer,
      save: async () => {},
    };
    pubsub = { subscribe: () => () => {}, publish: () => {} };
    close() {}
  },
}));

import { configureCrdtHost, crdtLoad, crdtLoadNewer } from "../src/crdt-host";

function fakeWindow() {
  const send = vi.fn();
  return { send, wc: { isDestroyed: () => false, send } as unknown as WebContents };
}

describe("crdtLoadNewer", () => {
  beforeEach(() => void (dir.path = mkdtempSync(join(tmpdir(), "crdt-host-"))));
  afterEach(() => rmSync(dir.path, { recursive: true, force: true }));

  it("answers the window asking, and tells the others", async () => {
    configureCrdtHost("http://localhost", () => "key");
    const [asking, other] = [fakeWindow(), fakeWindow()];
    await crdtLoad("d1", asking.wc);
    await crdtLoad("d1", other.wc);
    await vi.waitFor(() => expect(other.send).toHaveBeenCalledWith("crdt:refresh:d1", "done"));
    asking.send.mockClear();
    other.send.mockClear();

    cloud.newer = new Uint8Array([2]);
    expect(await crdtLoadNewer("d1", asking.wc)).toEqual(new Uint8Array([2]));
    expect(asking.send).not.toHaveBeenCalled();
    expect(other.send).toHaveBeenCalledWith("crdt:update:d1", Buffer.from([2]));

    other.send.mockClear();
    cloud.newer = null;
    expect(await crdtLoadNewer("d1", asking.wc)).toBeNull();
    expect(other.send).not.toHaveBeenCalled();
  });
});
