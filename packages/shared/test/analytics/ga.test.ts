import { afterEach, describe, expect, it, vi } from "vitest";
import { GA_SIGN_UP_COOKIE, gaEvent, gaEventSent, isMacDownload, reportAgentConnect, reportMacDownload, signUpMethodIn } from "../../src/analytics/ga";
import { MAC_DOWNLOAD_URL } from "../../src/downloads";

// The Google Analytics events: sent through gtag where the web app loaded it,
// nothing anywhere else.

afterEach(() => vi.unstubAllGlobals());

describe("gaEvent", () => {
  it("does nothing where gtag is not loaded", () => {
    expect(() => gaEvent("sign_up", { method: "google" })).not.toThrow();
  });

  it("hands the event to gtag where it is loaded", () => {
    const gtag = vi.fn();
    vi.stubGlobal("gtag", gtag);
    gaEvent("sign_up", { method: "google" });
    gaEvent("page_ping");
    expect(gtag.mock.calls).toEqual([
      ["event", "sign_up", { method: "google" }],
      ["event", "page_ping", {}],
    ]);
  });
});

describe("gaEventSent", () => {
  afterEach(() => vi.useRealTimers());

  it("settles at once where gtag is not loaded", async () => {
    await expect(gaEventSent("sign_up", { method: "google" }, 1000)).resolves.toBeUndefined();
  });

  it("settles when gtag.js says the event was sent", async () => {
    const gtag = vi.fn();
    vi.stubGlobal("gtag", gtag);
    let settled = false;
    const sent = gaEventSent("sign_up", { method: "google" }, 60_000).then(() => (settled = true));
    expect(gtag).toHaveBeenCalledWith("event", "sign_up", expect.objectContaining({ method: "google", event_timeout: 60_000 }));
    await Promise.resolve();
    expect(settled).toBe(false);
    gtag.mock.calls[0][2].event_callback();
    await sent;
    expect(settled).toBe(true);
  });

  it("gives up after the timeout when gtag.js never sends it", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("gtag", vi.fn());
    let settled = false;
    const sent = gaEventSent("sign_up", { method: "email" }, 3000).then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(2999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await sent;
    expect(settled).toBe(true);
  });
});

describe("isMacDownload", () => {
  it("is the permalink or a .dmg on this repo's releases, and nothing else", () => {
    expect(isMacDownload(MAC_DOWNLOAD_URL)).toBe(true);
    expect(isMacDownload("https://github.com/Markbase-Team/Markbase/releases/download/v2.2.5/Markbase-arm64.dmg")).toBe(true);
    expect(isMacDownload("https://github.com/Markbase-Team/Markbase/releases/download/v2.2.5/Markbase-arm64.zip")).toBe(false);
    expect(isMacDownload("https://github.com/someone/else/releases/download/x.dmg")).toBe(false);
    expect(isMacDownload("https://markbase.so/")).toBe(false);
    expect(isMacDownload(null)).toBe(false);
    expect(isMacDownload(undefined)).toBe(false);
  });
});

describe("reportMacDownload", () => {
  it("sends GA's file_download with the file and the button's text", () => {
    const gtag = vi.fn();
    vi.stubGlobal("gtag", gtag);
    reportMacDownload(MAC_DOWNLOAD_URL, "  Download for Mac · v2.2.5 ");
    expect(gtag).toHaveBeenCalledWith("event", "file_download", {
      file_extension: "dmg",
      file_name: "Markbase-arm64.dmg",
      link_url: MAC_DOWNLOAD_URL,
      link_text: "Download for Mac · v2.2.5",
    });
  });

  it("sends an empty link text for a link with none", () => {
    const gtag = vi.fn();
    vi.stubGlobal("gtag", gtag);
    reportMacDownload(MAC_DOWNLOAD_URL, null);
    expect(gtag).toHaveBeenCalledWith("event", "file_download", expect.objectContaining({ link_text: "" }));
  });
});

describe("signUpMethodIn", () => {
  it("reads the method from document.cookie, or null", () => {
    expect(signUpMethodIn(`a=1; ${GA_SIGN_UP_COOKIE}=google; b=2`)).toBe("google");
    expect(signUpMethodIn(`${GA_SIGN_UP_COOKIE}=e%3Dmail`)).toBe("e=mail");
    expect(signUpMethodIn(`${GA_SIGN_UP_COOKIE}=`)).toBeNull();
    expect(signUpMethodIn("a=1")).toBeNull();
    expect(signUpMethodIn("")).toBeNull();
  });
});

describe("reportAgentConnect", () => {
  it("sends connect_agent with how, and the connector's name when there is one", () => {
    const gtag = vi.fn();
    vi.stubGlobal("gtag", gtag);
    reportAgentConnect("connector", "Claude".padEnd(50, "x"));
    reportAgentConnect("api_key");
    expect(gtag).toHaveBeenNthCalledWith(1, "event", "connect_agent", { via: "connector", agent: "Claude".padEnd(40, "x") });
    expect(gtag).toHaveBeenNthCalledWith(2, "event", "connect_agent", { via: "api_key" });
  });
});
