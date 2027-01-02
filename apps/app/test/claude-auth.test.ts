import { describe, expect, it } from "vitest";
import { codeProblem, extractAuthUrl, loginEnv, loginError, loginResult } from "../src/claude-auth";

// The parts of the Claude sign-in that decide something: which code may be sent
// to the CLI, what a failure says, and the limit its localhost server is given.

const url = "https://claude.com/cai/oauth/authorize?code=true&state=abc-123&redirect_uri=x";
/** As Claude Code 2.1.358 prints it: the state is not in it. */
const shortUrl = "https://claude.ai/oauth/authorize?z-Ab_1";

describe("codeProblem", () => {
  it("lets this sign-in's code through, with the space a paste brings", () => {
    expect(codeProblem(" the-code#abc-123\n", url)).toBeNull();
    expect(codeProblem("the-code#abc-123", null)).toBeNull();
    expect(codeProblem("the-code#abc-123", shortUrl)).toBeNull();
  });

  it("stops an earlier page's code, and half of one", () => {
    expect(codeProblem("the-code#older", url)).toContain("earlier sign-in page");
    expect(codeProblem("the-code", url)).toContain("not the whole code");
    expect(codeProblem("  ", url)).toContain("not the whole code");
  });
});

describe("loginError", () => {
  it("says what to do when the server refuses the code, and otherwise what the CLI said", () => {
    expect(loginError("Login failed: Request failed with status code 400\n", 1)).toContain("Start again for a new one");
    expect(loginError("Couldn't log in: That code wasn't accepted. It may be incomplete, expired, already used.\n", 1)).toContain("Start again for a new one");
    expect(loginError("Login failed: no network\n", 1)).toBe("Login failed: no network");
    expect(loginError("", 3)).toContain("code 3");
  });
});

describe("loginResult", () => {
  it("does not call it signed in when the sign-in was not kept", () => {
    expect(loginResult({ loggedIn: true })).toEqual({ ok: true });
    expect(loginResult({ loggedIn: false })).toMatchObject({ ok: false, error: expect.stringContaining("could not save it") });
    // Not known is not a no.
    expect(loginResult({ loggedIn: false, error: "timed out" })).toEqual({ ok: true });
  });
});

describe("loginEnv", () => {
  it("raises the header limit and keeps what was set", () => {
    expect(loginEnv({ PATH: "/bin" })).toEqual({ PATH: "/bin", BUN_OPTIONS: "--max-http-header-size=1048576" });
    expect(loginEnv({ BUN_OPTIONS: "--smol" }).BUN_OPTIONS).toBe("--smol --max-http-header-size=1048576");
  });
});

describe("extractAuthUrl", () => {
  it("reads the URL out of the hyperlink it is printed as", () => {
    expect(extractAuthUrl(`visit: \x1b]8;;${url}\x07${url}\x1b]8;;\x07\n`)).toBe(url);
    expect(extractAuthUrl(`If the browser didn't open, visit:\n${shortUrl}\nPaste code here if prompted > `)).toBe(shortUrl);
  });
});
