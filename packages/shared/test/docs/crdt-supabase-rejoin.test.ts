import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseDocPubSub, bytesToBase64 } from "../../src/docs/crdt-supabase";

// The server closes a private channel when its token runs out, which happens
// in a tab left in the background. realtime-js does not join such a channel
// again, so a document open in that tab stopped hearing of edits for good.

type Status = "SUBSCRIBED" | "CHANNEL_ERROR" | "CLOSED";

class FakeChannel {
  status: (s: Status) => void = () => {};
  deliver: (msg: { payload: { u: string } }) => void = () => {};
  constructor(readonly topic: string) {}
  on(_type: string, filter: { event: string }, cb: FakeChannel["deliver"]): this {
    if (filter.event === "update") this.deliver = cb;
    return this;
  }
  subscribe(cb: FakeChannel["status"]): this {
    this.status = cb;
    return this;
  }
}

function setup() {
  const opened: FakeChannel[] = [];
  const client = {
    channel: (topic: string) => {
      const ch = new FakeChannel(topic);
      opened.push(ch);
      return ch;
    },
    // As realtime-js does: leaving a channel closes it, and says so.
    removeChannel: async (ch: FakeChannel) => ch.status("CLOSED"),
  };
  return { opened, pubsub: new SupabaseDocPubSub(client as unknown as SupabaseClient) };
}

describe("SupabaseDocPubSub: a channel that is lost", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("opens a new one when the server closes it, and hears edits on it", () => {
    const { opened, pubsub } = setup();
    const heard: Uint8Array[] = [];
    const onJoined = vi.fn();
    pubsub.subscribe("d1", (u) => heard.push(u), onJoined);
    opened[0].status("SUBSCRIBED");
    expect(onJoined).toHaveBeenCalledTimes(1);

    opened[0].status("CLOSED");
    vi.advanceTimersByTime(1_000);
    expect(opened).toHaveLength(2);
    opened[1].status("SUBSCRIBED");
    expect(onJoined).toHaveBeenCalledTimes(2);
    opened[1].deliver({ payload: { u: bytesToBase64(new Uint8Array([7])) } });
    expect(heard).toEqual([new Uint8Array([7])]);
  });

  it("waits longer each time it is closed again, and leaves an error to realtime-js", () => {
    const { opened, pubsub } = setup();
    pubsub.subscribe("d1", () => {});
    opened[0].status("CHANNEL_ERROR");
    vi.advanceTimersByTime(60_000);
    expect(opened).toHaveLength(1);
    opened[0].status("CLOSED");
    vi.advanceTimersByTime(1_000);
    opened[1].status("CLOSED");
    vi.advanceTimersByTime(1_000);
    expect(opened).toHaveLength(2);
    vi.advanceTimersByTime(1_000);
    expect(opened).toHaveLength(3);
  });

  it("opens nothing once the subscriber has left", () => {
    const { opened, pubsub } = setup();
    const stop = pubsub.subscribe("d1", () => {});
    stop();
    vi.advanceTimersByTime(60_000);
    const again = pubsub.subscribe("d2", () => {});
    opened[1].status("CLOSED");
    again();
    vi.advanceTimersByTime(60_000);
    expect(opened).toHaveLength(2);
  });
});
