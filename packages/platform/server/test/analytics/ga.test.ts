import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GA_COLLECT_URL,
  clientIdFromCookie,
  gaVisitor,
  reportAgentConnect,
  reportSignUp,
  sendGaEvent,
  sessionIdFromCookie,
  type CookieReader,
} from "../../src/analytics/ga";

// Google Analytics events from the server (Measurement Protocol): tied to the
// browser's own GA visitor when it has one, counted under a made-up one when
// it does not, and nothing at all without GA_API_SECRET.

function jar(values: Record<string, string>): CookieReader {
  return { get: (name) => (name in values ? { value: values[name] } : undefined) };
}

const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: 204 }));
/** The one Measurement Protocol call made: its address and its body. */
function sent() {
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0];
  return { url: new URL(url), body: JSON.parse(String(init.body)) };
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("GA_API_SECRET", "s3cret");
});
afterEach(() => {
  fetchMock.mockClear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("clientIdFromCookie", () => {
  it("reads the visitor id out of _ga, and nothing else", () => {
    expect(clientIdFromCookie("GA1.1.1234567890.1766000000")).toBe("1234567890.1766000000");
    expect(clientIdFromCookie("GA1.2.42.1766000000")).toBe("42.1766000000");
    expect(clientIdFromCookie("not-a-ga-cookie")).toBeNull();
    expect(clientIdFromCookie(undefined)).toBeNull();
  });
});

describe("sessionIdFromCookie", () => {
  it("reads the visit id out of both shapes gtag.js writes", () => {
    expect(sessionIdFromCookie("GS1.1.1766500000.3.1.1766500100.0.0.0")).toBe("1766500000");
    expect(sessionIdFromCookie("GS2.1.s1766500000$o3$g1$t1766500100$j60$l0$h0")).toBe("1766500000");
    expect(sessionIdFromCookie("GS2.1.sabc$o3")).toBeNull();
    expect(sessionIdFromCookie(undefined)).toBeNull();
  });
});

describe("gaVisitor", () => {
  it("is the browser's GA visitor and visit, for the account", () => {
    const visitor = gaVisitor(jar({ _ga: "GA1.1.111.222", _ga_0BYMHHF3LY: "GS2.1.s333$o1" }), "user-1");
    expect(visitor).toEqual({ clientId: "111.222", sessionId: "333", userId: "user-1" });
  });

  it("makes up a visitor in GA's shape for a browser that never loaded GA", () => {
    const visitor = gaVisitor(jar({}), "user-1", new Date("2026-12-24T00:00:00Z"));
    expect(visitor.clientId).toMatch(/^\d+\.1798070400$/);
    expect(visitor.sessionId).toBeNull();
  });
});

describe("sendGaEvent", () => {
  it("posts the event to the Markbase property, tied to the visitor and the visit", async () => {
    await sendGaEvent({ clientId: "111.222", sessionId: "333", userId: "user-1" }, "sign_up", { method: "google" });
    const { url, body } = sent();
    expect(`${url.origin}${url.pathname}`).toBe(GA_COLLECT_URL);
    expect(url.searchParams.get("measurement_id")).toBe("G-0BYMHHF3LY");
    expect(url.searchParams.get("api_secret")).toBe("s3cret");
    expect(body).toEqual({
      client_id: "111.222",
      user_id: "user-1",
      events: [{ name: "sign_up", params: { method: "google", engagement_time_msec: 1, session_id: "333" } }],
    });
  });

  it("leaves the visit out when there is none, and sends no parameters when given none", async () => {
    await sendGaEvent({ clientId: "1.2", sessionId: null, userId: "u" }, "ping");
    expect(sent().body.events).toEqual([{ name: "ping", params: { engagement_time_msec: 1 } }]);
  });

  it("names no account for a visitor without one", async () => {
    await sendGaEvent(gaVisitor(jar({ _ga: "GA1.1.111.222" }), null), "ping");
    expect(sent().body).toEqual({ client_id: "111.222", events: [{ name: "ping", params: { engagement_time_msec: 1 } }] });
  });

  it("does nothing without GA_API_SECRET (the dev server, a self-hosted copy)", async () => {
    vi.stubEnv("GA_API_SECRET", "  ");
    await sendGaEvent({ clientId: "1.2", sessionId: null, userId: "u" }, "sign_up");
    vi.stubEnv("GA_API_SECRET", undefined);
    await sendGaEvent({ clientId: "1.2", sessionId: null, userId: "u" }, "sign_up");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never throws when GA cannot be reached, and says so in the log", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchMock.mockRejectedValueOnce(new Error("network down"));
    await expect(sendGaEvent({ clientId: "1.2", sessionId: null, userId: "u" }, "sign_up")).resolves.toBeUndefined();
    fetchMock.mockRejectedValueOnce("timeout");
    await sendGaEvent({ clientId: "1.2", sessionId: null, userId: "u" }, "connect_agent");
    expect(warn.mock.calls.map((c) => c[0])).toEqual(["[ga] sign_up not sent: network down", "[ga] connect_agent not sent: timeout"]);
  });
});

describe("reportSignUp", () => {
  it("sends GA's sign_up with the method", async () => {
    await reportSignUp({ clientId: "1.2", sessionId: null, userId: "u" }, "email");
    expect(sent().body.events[0]).toEqual({ name: "sign_up", params: { method: "email", engagement_time_msec: 1 } });
  });
});

describe("reportAgentConnect", () => {
  it("sends connect_agent with how, and the connector's name cut to 40 characters", async () => {
    await reportAgentConnect({ clientId: "1.2", sessionId: null, userId: "u" }, "connector", "Claude".padEnd(50, "x"));
    expect(sent().body.events[0].params).toEqual({ via: "connector", agent: "Claude".padEnd(40, "x"), engagement_time_msec: 1 });
  });

  it("sends just how for a dashboard key", async () => {
    await reportAgentConnect({ clientId: "1.2", sessionId: null, userId: "u" }, "api_key");
    expect(sent().body.events[0].params).toEqual({ via: "api_key", engagement_time_msec: 1 });
  });
});
