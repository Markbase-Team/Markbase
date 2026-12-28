import { describe, it, expect, vi } from "vitest";
import {
  APP_BUNDLE_ID,
  MARKDOWN_CONTENT_TYPE,
  becomeDefaultMarkdownOpener,
  defaultMarkdownOpener,
  defaultOpenerStatus,
  opensMarkdown,
  shouldOfferDefaultOpener,
  type OfferFacts,
  type RunScript,
} from "../src/default-opener";

// The offer to open markdown files with Markbase is answered once, and made only where
// saying yes would change something. These pin that decision, and what counts
// as macOS having taken the change — with a fake in place of osascript.

const firstSignIn: OfferFacts = {
  platform: "darwin",
  packaged: true,
  signedIn: true,
  answeredBefore: false,
  currentOpener: "com.apple.TextEdit",
};

describe("shouldOfferDefaultOpener", () => {
  it("offers after a first sign-in when another app opens markdown", () => {
    expect(shouldOfferDefaultOpener(firstSignIn)).toBe(true);
  });

  it("offers when the current opener could not be read", () => {
    expect(shouldOfferDefaultOpener({ ...firstSignIn, currentOpener: null })).toBe(true);
  });

  it("does not offer twice", () => {
    expect(shouldOfferDefaultOpener({ ...firstSignIn, answeredBefore: true })).toBe(false);
  });

  it("does not offer what is already so, whatever the id's case", () => {
    expect(
      shouldOfferDefaultOpener({ ...firstSignIn, currentOpener: APP_BUNDLE_ID.toUpperCase() })
    ).toBe(false);
  });

  it("does not offer before sign-in, off the Mac, or in a dev build", () => {
    expect(shouldOfferDefaultOpener({ ...firstSignIn, signedIn: false })).toBe(false);
    expect(shouldOfferDefaultOpener({ ...firstSignIn, platform: "win32" })).toBe(false);
    expect(shouldOfferDefaultOpener({ ...firstSignIn, packaged: false })).toBe(false);
  });
});

/** A LaunchServices that remembers one handler, and can refuse to change it. */
function fakeLaunchServices(initial: string, status = "0"): RunScript & { calls: string[][] } {
  let handler = initial;
  const calls: string[][] = [];
  const run = async (_script: string, args: string[]): Promise<string | null> => {
    calls.push(args);
    if (args.length === 1) return handler;
    if (status === "0") handler = args[1];
    return status;
  };
  return Object.assign(run, { calls });
}

describe("the default markdown opener", () => {
  it("reads the handler of the markdown content type", async () => {
    const run = fakeLaunchServices("com.apple.TextEdit");
    expect(await defaultMarkdownOpener(run)).toBe("com.apple.TextEdit");
    expect(run.calls).toEqual([[MARKDOWN_CONTENT_TYPE]]);
  });

  it("answers null when nothing could be read", async () => {
    expect(await defaultMarkdownOpener(async () => null)).toBeNull();
    expect(await defaultMarkdownOpener(async () => "")).toBeNull();
  });

  it("becomes the default and confirms it by reading back", async () => {
    const run = fakeLaunchServices("com.apple.TextEdit");
    expect(await becomeDefaultMarkdownOpener(run)).toBe(true);
    expect(run.calls[0]).toEqual([MARKDOWN_CONTENT_TYPE, APP_BUNDLE_ID]);
    expect(await defaultMarkdownOpener(run)).toBe(APP_BUNDLE_ID);
  });

  it("says no when macOS refuses, without waiting for what will not come", async () => {
    const wait = vi.fn(async () => {});
    expect(await becomeDefaultMarkdownOpener(fakeLaunchServices("com.apple.TextEdit", "-54"), wait)).toBe(false);
    expect(await becomeDefaultMarkdownOpener(async () => null, wait)).toBe(false);
    expect(wait).not.toHaveBeenCalled();
  });

  it("gives the person minutes to answer macOS's own question, not seconds", async () => {
    const timeouts: (number | undefined)[] = [];
    const run: RunScript = async (_script, args, timeoutMs) => {
      if (args.length === 2) timeouts.push(timeoutMs);
      return args.length === 2 ? "0" : APP_BUNDLE_ID;
    };
    expect(await becomeDefaultMarkdownOpener(run)).toBe(true);
    expect(timeouts[0]).toBeGreaterThanOrEqual(60_000);
  });

  it("waits for a change macOS took but has yet to make", async () => {
    let handler = "com.apple.TextEdit";
    let waits = 0;
    const run: RunScript = async (_script, args) => (args.length === 2 ? "0" : handler);
    const wait = async () => {
      if (++waits === 3) handler = APP_BUNDLE_ID;
    };
    expect(await becomeDefaultMarkdownOpener(run, wait)).toBe(true);
    expect(waits).toBe(3);
  });

  it("stops waiting when the person kept the app they had", async () => {
    const wait = vi.fn(async () => {});
    const run: RunScript = async (_script, args) => (args.length === 2 ? "0" : "com.apple.TextEdit");
    expect(await becomeDefaultMarkdownOpener(run, wait)).toBe(false);
    expect(wait).toHaveBeenCalledTimes(60);
  });

  it("knows whether markdown opens here", async () => {
    expect(await opensMarkdown(fakeLaunchServices(APP_BUNDLE_ID))).toBe(true);
    expect(await opensMarkdown(fakeLaunchServices("com.apple.TextEdit"))).toBe(false);
    expect(await opensMarkdown(async () => null)).toBe(false);
  });
});

describe("defaultOpenerStatus", () => {
  const { currentOpener: _ignored, ...rest } = firstSignIn;
  const facts = { ...rest, shownBefore: false };

  it("asks when another app opens markdown, and says so when this one does", async () => {
    expect(await defaultOpenerStatus(facts, fakeLaunchServices("com.apple.TextEdit"))).toBe("ask");
    expect(await defaultOpenerStatus(facts, fakeLaunchServices(APP_BUNDLE_ID))).toBe("already");
  });

  it("asks a Mac that only saw the step once more, unless markdown opens here", async () => {
    const seen = { ...facts, shownBefore: true };
    expect(await defaultOpenerStatus(seen, fakeLaunchServices("com.apple.TextEdit"))).toBe("ask");
    expect(await defaultOpenerStatus(seen, fakeLaunchServices(APP_BUNDLE_ID))).toBe("skip");
  });

  it("skips without asking macOS where the question means nothing", async () => {
    const run = fakeLaunchServices("com.apple.TextEdit");
    expect(await defaultOpenerStatus({ ...facts, answeredBefore: true }, run)).toBe("skip");
    expect(await defaultOpenerStatus({ ...facts, packaged: false }, run)).toBe("skip");
    expect(run.calls).toEqual([]);
  });
});
