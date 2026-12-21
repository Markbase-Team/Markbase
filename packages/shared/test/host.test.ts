import { describe, it, expect } from "vitest";
import { declareDesktopApp, isDesktopApp, isDesktopUserAgent, isPhoneUserAgent, DESKTOP_UA_TOKEN } from "../src/host";

const CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36";

describe("host", () => {
  it("knows a desktop window by the app's own token", () => {
    expect(isDesktopUserAgent(`${CHROME} Electron/38.0.0 ${DESKTOP_UA_TOKEN}/2.2.1`)).toBe(true);
    expect(isDesktopUserAgent(CHROME)).toBe(false);
    expect(isDesktopUserAgent(null)).toBe(false);
    expect(isDesktopUserAgent("")).toBe(false);
  });

  it("knows a phone by its browser, not an iPad, an Android tablet or a computer", () => {
    expect(isPhoneUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1")).toBe(true);
    expect(isPhoneUserAgent("Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Mobile Safari/537.36")).toBe(true);
    expect(isPhoneUserAgent("Mozilla/5.0 (Linux; Android 15; SM-X910) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36")).toBe(false);
    expect(isPhoneUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15")).toBe(false);
    expect(isPhoneUserAgent(CHROME)).toBe(false);
    expect(isPhoneUserAgent(null)).toBe(false);
    expect(isPhoneUserAgent("")).toBe(false);
  });

  it("still takes a pre-2.2.1 desktop build (Electron, no token) for the app", () => {
    expect(isDesktopUserAgent(`${CHROME} Electron/33.0.0`)).toBe(true);
  });

  it("is the desktop app only once the shell says so", () => {
    expect(isDesktopApp()).toBe(false);
    declareDesktopApp();
    expect(isDesktopApp()).toBe(true);
  });
});
