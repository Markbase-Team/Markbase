import { describe, it, expect } from "vitest";
import { updateFeedOverride, updateMenuItem } from "../src/update-state";

describe("updateMenuItem", () => {
  it("offers a check when idle or after an error", () => {
    expect(updateMenuItem({ kind: "idle" })).toEqual({
      label: "Check for Updates…",
      enabled: true,
      action: "check",
    });
    expect(updateMenuItem({ kind: "error", message: "offline" }).action).toBe("check");
  });

  it("is disabled while checking or downloading", () => {
    expect(updateMenuItem({ kind: "checking" }).enabled).toBe(false);
    const dl = updateMenuItem({ kind: "downloading", version: "2.3.0", percent: 41.6 });
    expect(dl).toEqual({ label: "Downloading Markbase 2.3.0… 42%", enabled: false, action: "none" });
  });

  it("offers the restart once an update is ready", () => {
    expect(updateMenuItem({ kind: "ready", version: "2.3.0" })).toEqual({
      label: "Restart to Update to 2.3.0",
      enabled: true,
      action: "restart",
    });
  });
});

describe("updateFeedOverride", () => {
  it("is off unless MARKBASE_UPDATE_URL is an http(s) URL", () => {
    expect(updateFeedOverride({})).toBeNull();
    expect(updateFeedOverride({ MARKBASE_UPDATE_URL: "  " })).toBeNull();
    expect(updateFeedOverride({ MARKBASE_UPDATE_URL: "not a url" })).toBeNull();
    expect(updateFeedOverride({ MARKBASE_UPDATE_URL: "file:///tmp/feed" })).toBeNull();
    expect(updateFeedOverride({ MARKBASE_UPDATE_URL: "http://127.0.0.1:8080" })).toBe(
      "http://127.0.0.1:8080/"
    );
  });
});
