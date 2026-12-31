// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// How many people finish /boss: the page reports a copied prompt and an opened
// AI, the server a badge link opened, and neither reports a browser that asked
// not to be counted at /boss/mine.

let jar: Record<string, string> = {};
let head: Record<string, string> = {};
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n in jar ? { value: jar[n] } : undefined), has: (n: string) => n in jar }),
  headers: async () => new Headers(head),
}));
vi.mock("next/font/local", () => ({ default: () => ({ className: "font" }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock("@/lib/instance-url", () => ({ instanceUrl: async () => "https://markbase.so" }));
vi.mock("@/lib/boss-links", () => ({ shareBossPath: async () => "/boss/abcdefgh1" }));

const later: (() => Promise<unknown>)[] = [];
vi.mock("@/lib/after-response", () => ({ afterResponse: (work: () => Promise<unknown>) => void later.push(work) }));

let copies = true;
vi.mock("@markbase/ui/clipboard", () => ({ copyText: async () => copies }));

const { default: BossPage } = await import("@/app/boss/page");
const { BossView } = await import("@/app/boss/view");
const { Copy, CopyAndOpen } = await import("@/app/boss/copy");
const { GET } = await import("@/app/boss/mine/route");
const { MINE_COOKIE } = await import("@/lib/boss-tracking");

const gtag = vi.fn();
const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
const reported = () => gtag.mock.calls.map(([, name, params]) => [name, params.content_id]);

beforeEach(() => {
  jar = {};
  head = { "sec-fetch-mode": "navigate" };
  copies = true;
  later.length = 0;
  vi.stubGlobal("gtag", gtag);
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("GA_API_SECRET", "s3cret");
});
afterEach(() => {
  cleanup();
  gtag.mockClear();
  fetchMock.mockClear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("the page", () => {
  it("reports each way to copy the prompt by name, and an AI it opens", async () => {
    render(await BossView({ shared: null }));
    // Found first: a button that was pressed says Copied for a while.
    const [topBar, sample] = screen.getAllByText("Copy the prompt");
    const press = async (button: HTMLElement) => {
      const before = gtag.mock.calls.length;
      fireEvent.click(button);
      await waitFor(() => expect(gtag.mock.calls.length).toBeGreaterThan(before));
    };
    await press(topBar);
    await press(sample);
    await press(screen.getByText("Cursor"));
    await press(screen.getByText("Any other AI or agent"));
    await press(screen.getByText("Copy the short line"));
    await press(screen.getByText("Claude"));
    await waitFor(() => expect(reported()).toHaveLength(7));
    expect(reported()).toEqual([
      ["boss_prompt_copied", "top bar"],
      ["boss_prompt_copied", "sample badge"],
      ["boss_prompt_copied", "Cursor"],
      ["boss_prompt_copied", "any other"],
      ["boss_prompt_copied", "short line"],
      ["boss_ai_opened", "Claude"],
      ["boss_prompt_copied", "Claude"],
    ]);
  });

  it("reports the prompt copied from someone's badge, and not their link", async () => {
    render(await BossView({ shared: { type: "ghost", counts: {} }, path: "/boss/abcdefgh1" }));
    fireEvent.click(screen.getByText("Copy my link"));
    await screen.findByText("Copied");
    fireEvent.click(screen.getByText("Get yours: copy the prompt"));
    await waitFor(() => expect(reported()).toEqual([["boss_prompt_copied", "shared badge"]]));
  });

  it("reports nothing in a browser that is not counted, and says so", async () => {
    jar = { [MINE_COOKIE]: "1" };
    render(await BossView({ shared: null }));
    expect(screen.getByText("Count them").getAttribute("href")).toBe("/boss/mine?off=1");
    fireEvent.click(screen.getByText("Claude"));
    await screen.findByText("Copied, now paste");
    fireEvent.click(screen.getByText("Cursor"));
    await screen.findByText("Copied");
    expect(gtag).not.toHaveBeenCalled();
  });

  it("does not call a prompt copied when the browser refused", async () => {
    copies = false;
    render(
      <>
        <Copy text="p" className="" counts="top bar">Copy</Copy>
        <CopyAndOpen text="p" href="https://claude.ai/new" className="" counts="Claude">Open</CopyAndOpen>
      </>
    );
    fireEvent.click(screen.getByText("Copy"));
    fireEvent.click(screen.getByText("Open"));
    await new Promise((r) => setTimeout(r, 0));
    expect(reported()).toEqual([["boss_ai_opened", "Claude"]]);
  });
});

describe("the link an AI wrote", () => {
  const open = () => expect(BossPage({ searchParams: Promise.resolve({ type: "ghost" }) })).rejects.toThrow("redirect /boss/abcdefgh1");

  it("reports a badge made, by type, for the visitor GA knows, after the response", async () => {
    jar = { _ga: "GA1.1.111.222" };
    await open();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(later).toHaveLength(1);
    await later[0]();
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
      client_id: "111.222",
      events: [{ name: "boss_badge_made", params: { content_id: "ghost", engagement_time_msec: 1 } }],
    });
  });

  it("reports nothing for the page itself, with no result in its address", async () => {
    expect((await BossPage({ searchParams: Promise.resolve({}) })).type).toBe(BossView);
    expect(later).toHaveLength(0);
  });

  it("reports nothing for an app that only reads the link", async () => {
    head = {};
    await open();
    expect(later).toHaveLength(0);
  });

  it("reports nothing in a browser that is not counted", async () => {
    jar = { [MINE_COOKIE]: "1" };
    await open();
    expect(later).toHaveLength(0);
  });
});

describe("/boss/mine", () => {
  const visit = (url: string) => GET(new NextRequest(url));

  it("stops counting this browser for a year, and goes to the page", () => {
    const res = visit("https://markbase.so/boss/mine");
    expect(res.headers.get("location")).toBe("/boss");
    expect(res.cookies.get(MINE_COOKIE)).toMatchObject({ value: "1", path: "/boss", maxAge: 31536000, httpOnly: true, secure: true });
  });

  it("counts it again with ?off=1, and works on a dev server", () => {
    expect(visit("http://localhost:3003/boss/mine?off=1").cookies.get(MINE_COOKIE)).toMatchObject({ maxAge: 0, secure: false });
  });
});
