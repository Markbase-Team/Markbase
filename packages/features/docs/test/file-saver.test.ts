import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FileSaveResult } from "@markbase/shared/docs";
import { FileSaver, type Saving } from "../src/ui/file-saver";

// A file as its editor changes it: when it is saved, from which copy, and what
// happens to changes that cannot be.

let revision = 0;
const send = vi.fn<(bytes: Uint8Array<ArrayBuffer>, base: string) => Promise<FileSaveResult>>();
const said: Saving[] = [];
const state = () => said.at(-1)?.state;

function open(changed = false) {
  const saver = new FileSaver("v1", send, (s) => said.push(s));
  saver.opened({ revision: () => revision, bytes: async () => new Uint8Array([revision]) }, changed);
  return {
    saver,
    edit: () => {
      revision++;
      saver.touched();
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  revision = 5;
  said.length = 0;
  send.mockReset().mockImplementation(async (bytes) => ({ ok: true, sha256: `v${bytes[0]}` }));
});
afterEach(() => void vi.useRealTimers());

describe("saving a file as it is edited", () => {
  it("tries again once there is a connection, and not what was refused", async () => {
    send.mockRejectedValueOnce(new Error("no network"));
    const { saver, edit } = open();
    saver.retry();
    edit();
    await vi.advanceTimersByTimeAsync(2_000);
    saver.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(state()).toBe("saved");
    send.mockResolvedValue({ ok: false, reason: "No room." });
    edit();
    await vi.advanceTimersByTimeAsync(2_000);
    saver.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("saves once typing stops, each time from the copy the last save left", async () => {
    const { saver, edit } = open();
    saver.touched(); // a click
    await vi.advanceTimersByTimeAsync(10_000);
    expect(send).not.toHaveBeenCalled();

    edit();
    edit();
    expect(state()).toBe("saving");
    await vi.advanceTimersByTimeAsync(2_000);
    edit();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(send.mock.calls.map(([bytes, base]) => [bytes[0], base])).toEqual([[7, "v1"], [8, "v7"]]);
    expect(state()).toBe("saved");
  });

  it("saves while someone goes on typing", async () => {
    const { edit } = open();
    for (let i = 0; i < 25; i++) {
      edit();
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("saves what was typed during a save, after it", async () => {
    let arrive = (_: FileSaveResult) => {};
    send.mockImplementationOnce(() => new Promise((done) => (arrive = done)));
    const { edit } = open();
    edit();
    await vi.advanceTimersByTimeAsync(2_000);
    edit();
    arrive({ ok: true, sha256: "v6" });
    await vi.advanceTimersByTimeAsync(0);
    expect(state()).toBe("saving");
    await vi.advanceTimersByTimeAsync(2_000);
    expect(send.mock.lastCall).toEqual([new Uint8Array([7]), "v6"]);
    expect(state()).toBe("saved");
  });

  it("saves a file that was changed while it was opening", async () => {
    open(true);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("says why it is not saved, and tries again with the next change", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    send.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { edit } = open();
    edit();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(said.at(-1)).toEqual({ state: "failed", reason: "Your changes are not saved. Check your connection." });
    edit();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(state()).toBe("saved");
  });

  it("overwrites nobody: it stops at a newer copy until the person chooses", async () => {
    send.mockResolvedValueOnce({ ok: false, newer: true });
    const { saver, edit } = open();
    edit();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(state()).toBe("newer");
    edit();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(send).toHaveBeenCalledTimes(1);

    await saver.keepMine("theirs");
    expect(send.mock.lastCall).toEqual([new Uint8Array([7]), "theirs"]);
    expect(state()).toBe("saved");
  });
});

describe("closing the editor", () => {
  it("saves the last changes, and nothing when there are none", async () => {
    const { saver, edit } = open();
    expect(await saver.close()).toBeNull();
    expect(send).not.toHaveBeenCalled();
    edit();
    expect(await open().saver.close()).toBeNull();
    expect(await saver.close()).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("waits for the save that is on its way, and sends what came after it", async () => {
    let arrive = (_: FileSaveResult) => {};
    send.mockImplementationOnce(() => new Promise((done) => (arrive = done)));
    const { saver, edit } = open();
    edit();
    await vi.advanceTimersByTimeAsync(2_000);
    edit();
    const closed = saver.close();
    arrive({ ok: true, sha256: "v6" });
    expect(await closed).toBeNull();
    expect(send.mock.lastCall).toEqual([new Uint8Array([7]), "v6"]);
  });

  it("gives back what could not be saved", async () => {
    const { saver, edit } = open();
    edit();
    send.mockResolvedValueOnce({ ok: false, newer: true });
    expect(await saver.close()).toMatchObject({ bytes: new Uint8Array([6]), reason: expect.stringContaining("changed somewhere else") });
  });
});
