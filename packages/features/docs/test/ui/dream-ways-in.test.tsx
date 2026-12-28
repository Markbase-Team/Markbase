// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DreamCredit } from "@markbase/shared/docs";

// The ways into the dream outside its window: the sidebar's card and row, the
// one window that tells everyone once, and the credit in Settings.

const json = vi.fn<(path: string, init?: RequestInit) => Promise<unknown>>();
vi.mock("@markbase/shared/api-client", () => ({ api: { json: (path: string, init?: RequestInit) => json(path, init), request: async (path: string, init?: RequestInit) => Response.json(await json(path, init)) } }));

const { allowanceTag, creditTag, DreamCreditSettings, endsLine, isLow, offerLine, spentWords } = await import("../../src/ui/dream-credit");
const { DreamRow, runningTag } = await import("../../src/ui/dream-row");
const { DreamIntro, resetDreamIntroForTests } = await import("../../src/ui/dream-intro");
const { invalidateCache } = await import("@markbase/ui/app-cache");

const NOW = new Date(2027, 0, 2, 12, 0);
const credit = (over: Partial<DreamCredit> = {}): DreamCredit => ({ state: "open", left: 25, total: 25, ends_at: new Date(2027, 0, 8, 12, 0).toISOString(), ...over });
const at = (day: number, hour: number) => new Date(2027, 0, day, hour, 20).toISOString();
const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const going = (over = {}) => ({ id: "r1", status: "running", error: null, ended_at: null, waiting: false, progress: { stage: "dream", done: 3, total: 8 }, ...over }) as const;
const ended = { id: "r1", status: "completed", error: null, ended_at: NOW.toISOString() };

/** What each path answers. */
let answers: Record<string, unknown> = {};
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  invalidateCache();
  resetDreamIntroForTests();
  answers = {};
  json.mockReset().mockImplementation(async (path) => {
    const a = answers[path.split("?")[0]];
    if (a === undefined) throw new Error("Offline");
    return a;
  });
});
afterEach(() => vi.useRealTimers());

describe("the words for a credit", () => {
  it("say the hour once it ends today or tomorrow", () => {
    expect(endsLine(at(8, 16), NOW)).toMatch(/^Ends .*8/);
    expect(endsLine(at(3, 16), NOW)).toMatch(/^Ends tomorrow at .*20/);
    expect(endsLine(at(2, 16), NOW)).toMatch(/^Ends today at .*20/);
  });

  it("offer the whole of it, or what is left", () => {
    expect(offerLine(credit(), NOW)).toMatch(/^\$25 free until .*8/);
    expect(offerLine(credit({ unused: true }), NOW)).toBe("$25 free for 7 days from your first dream.");
    expect(offerLine(credit({ left: 7.5 }), NOW)).toMatch(/^\$7\.50 free credit left until/);
  });

  it("change when it is nearly gone, and when there is nothing to spend", () => {
    expect([isLow(credit()), isLow(credit({ left: 4 })), isLow(credit({ ends_at: at(3, 16) })), isLow(credit({ state: "used", left: 0 }))]).toEqual([false, true, true, false]);
    expect(creditTag(credit({ left: 7.5 }))).toBe("$7.50 left");
    expect(creditTag(credit({ ends_at: at(3, 16) }))).toBe("Ends tomorrow");
    expect(creditTag(credit({ state: "over" }))).toBeNull();
    expect(spentWords(credit({ state: "used", left: 0 })).text).toMatch(/^You can't add more yet/);
  });
});

it("counts a month's documents before a credit, and says until when dreams are paused", () => {
  const month = (left: number) => ({ plan: "team", left, total: 600, renews_at: at(28, 12) }) as const;
  expect(allowanceTag({ monthly: month(1), credit: credit() })).toBe("1 doc left");
  expect(allowanceTag({ monthly: month(0), credit: credit({ left: 7.5 }) })).toBe("$7.50 left");
  expect(allowanceTag({ monthly: month(0), credit: null })).toMatch(/^Until .*28/);
  expect(allowanceTag({ credit: null })).toBeNull();
});

describe("the sidebar's way in", () => {
  const RUNS = "/api/v1/vaults/v1/runs";
  const onFiles = vi.fn();
  const show = async (role: "owner" | "member" = "owner") => {
    const view = render(<DreamRow vault={{ id: "v1", name: "Work", role }} onFiles={onFiles} />);
    await tick(0);
    await tick(0);
    return view;
  };
  beforeEach(() => onFiles.mockReset());

  it("offers a first dream, and opens the window", async () => {
    answers[RUNS] = { available: true, starts: true, credit: credit(), runs: [] };
    await show();
    expect(screen.getByTestId("dream-invite").textContent).toMatch(/Write it down\.Forget about it\..*\$25 free until/);
    fireEvent.click(screen.getByRole("button", { name: "Organize my vault" }));
    await tick(0);
    expect(screen.getByRole("button", { name: "Start dreaming" })).toBeTruthy();
    // Started there and closed: the row says so at once.
    answers[RUNS] = { available: true, starts: true, credit: credit(), runs: [going()] };
    answers[`${RUNS}/r1`] = going();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await tick(0);
    expect(screen.getByTestId("dream-row").textContent).toBe("Dreaming3 of 8");
  });

  it("follows a dream to its end, and says what is left", async () => {
    answers[RUNS] = { available: true, starts: true, credit: credit(), runs: [going()] };
    answers[`${RUNS}/r1`] = going();
    await show();
    delete answers[`${RUNS}/r1`];
    await tick(10_000);
    expect(screen.getByTestId("dream-row").textContent).toMatch(/^Dreaming/);
    answers[`${RUNS}/r1`] = ended;
    answers[RUNS] = { available: true, starts: true, credit: credit({ left: 20 }), runs: [ended] };
    await tick(10_000);
    expect(screen.getByTestId("dream-row").textContent).toBe("Dream again$20.00 left");
    expect(onFiles).toHaveBeenCalledTimes(1);
  });

  it("says dreams are paused once the month is used up", async () => {
    answers[RUNS] = { available: true, starts: true, credit: null, monthly: { plan: "pro", left: 0, total: 200, renews_at: at(28, 12) }, runs: [ended] };
    await show();
    expect(screen.getByTestId("dream-row").textContent).toMatch(/^Dreams pausedUntil .*28/);
  });

  it("only tells of dreams where none can be started", async () => {
    answers[RUNS] = { available: true, starts: true, credit: credit({ state: "over" }), runs: [] };
    const over = await show();
    expect(screen.getByTestId("dream-row").textContent).toBe("About dreams");
    over.unmount();
    answers[RUNS] = { available: true, starts: true, credit: null, runs: [ended] };
    const member = await show("member");
    expect(screen.getByTestId("dream-row").textContent).toBe("About dreams");
    member.unmount();
    invalidateCache();
    answers[RUNS] = { available: false, starts: false, credit: null, runs: [] };
    expect((await show()).container.innerHTML).toBe("");
  });

  it("says a dream is in line, or at work on something it cannot count", () => {
    expect(runningTag(going({ waiting: true }))).toBe("In line");
    expect(runningTag(going({ progress: null }))).toBe("Working");
  });
});

describe("the window that tells everyone once", () => {
  const CREDIT = "/api/v1/me/dream-credit";
  const onFocus = vi.fn();
  const onStepDone = vi.fn();
  const vaults = [{ id: "v1", name: "Work" }, { id: "v2", name: "Home" }, { id: "v3", name: "Empty" }];
  const show = async (ready = true, focused = "v3", step = false) => {
    const view = render(<DreamIntro ready={ready} step={step} onStepDone={onStepDone} vaults={vaults} focusedVaultId={focused} onFocus={onFocus} onFiles={() => {}} />);
    await tick(0);
    return view;
  };
  const answered = () => json.mock.calls.filter(([path]) => path === `${CREDIT}/introduced`).length;
  beforeEach(() => {
    onFocus.mockReset();
    onStepDone.mockReset();
    answers[CREDIT] = { credit: credit(), introduce: ["v1", "v2"], dreams: [] };
    answers[`${CREDIT}/introduced`] = { ok: true };
    for (const v of ["v1", "v2"]) answers[`/api/v1/vaults/${v}/runs`] = { available: true, starts: true, credit: credit(), runs: [] };
  });

  it("asks once, and takes no for good", async () => {
    const view = await show();
    expect(screen.getByTestId("dream-intro").textContent).toMatch(/\$25 free until .*No card needed\.Markbase is free for up to 200 documents\. Only dreams use credit\./);
    expect(answered()).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    await tick(0);
    expect(screen.queryByTestId("dream-intro")).toBeNull();
    expect(answered()).toBe(1);
    view.unmount();
    await show();
    expect(json.mock.calls.filter(([path]) => path === CREDIT)).toHaveLength(1);
  });

  it("closes with Escape as with no, also when that cannot be saved", async () => {
    delete answers[`${CREDIT}/introduced`];
    await show();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await tick(0);
    expect(screen.queryByTestId("dream-intro")).toBeNull();
  });

  it("goes on to the Dream window, on a vault with something in it, and starts nothing", async () => {
    await show();
    fireEvent.click(screen.getByRole("button", { name: "Organize my vault" }));
    await tick(0);
    expect(onFocus).toHaveBeenCalledWith("v1");
    expect(answered()).toBe(1);
    expect(screen.getByRole("combobox", { name: "Vault" }).textContent).toBe("Work");
    expect(json.mock.calls.some(([path, init]) => path.endsWith("/runs") && init?.method === "POST")).toBe(false);
    fireEvent.click(screen.getByText("Not yet"));
    await tick(0);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("stays on the vault they are in when a dream can read it", async () => {
    await show(true, "v2");
    fireEvent.click(screen.getByRole("button", { name: "Organize my vault" }));
    await tick(0);
    expect(onFocus).not.toHaveBeenCalled();
    expect(screen.getByRole("combobox", { name: "Vault" }).textContent).toBe("Home");
  });

  it("does not open over someone who types, while they are asked something else, or for one it is not for", async () => {
    (await show(false)).unmount();
    expect(json).not.toHaveBeenCalled();
    const typing = render(<DreamIntro ready vaults={vaults} focusedVaultId="v1" onFocus={onFocus} onFiles={() => {}} />);
    fireEvent.keyDown(document.body, { key: "a" });
    await tick(0);
    expect(screen.queryByTestId("dream-intro")).toBeNull();
    typing.unmount();
    for (const none of [{ credit: credit(), introduce: [], dreams: [] }, { credit: credit(), introduce: null, dreams: [] }, undefined]) {
      resetDreamIntroForTests();
      answers[CREDIT] = none;
      const view = await show();
      expect(screen.queryByTestId("dream-intro")).toBeNull();
      view.unmount();
    }
    expect(answered()).toBe(0);
  });

  it("tells a new account as one of its first steps, and asks it once it has something to read", async () => {
    answers[CREDIT] = { credit: credit(), introduce: [], dreams: [] };
    const view = render(<DreamIntro ready={false} vaults={vaults} focusedVaultId="v3" onFocus={onFocus} onFiles={() => {}} />);
    // The name of their vault, typed in those steps.
    fireEvent.keyDown(document.body, { key: "a" });
    view.rerender(<DreamIntro ready={false} step onStepDone={onStepDone} vaults={vaults} focusedVaultId="v3" onFocus={onFocus} onFiles={() => {}} />);
    await tick(0);
    expect(screen.getByTestId("dream-intro").textContent).toMatch(/Dream does it for your whole vault.*Write or import something of your own first/);
    expect(screen.queryByRole("button", { name: "Organize my vault" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    await tick(0);
    expect(screen.queryByTestId("dream-intro")).toBeNull();
    expect(answered()).toBe(0);
    expect(onStepDone).toHaveBeenCalledTimes(1);
    view.rerender(<DreamIntro ready vaults={vaults} focusedVaultId="v3" onFocus={onFocus} onFiles={() => {}} />);

    // Back after a while, on the same page: nothing to read still, then something.
    const away = async (minutes: number) => {
      fireEvent.blur(window);
      await tick(minutes * 60_000);
      fireEvent.focus(window);
      await tick(0);
    };
    await away(31);
    expect(screen.queryByTestId("dream-intro")).toBeNull();
    answers[CREDIT] = { credit: credit(), introduce: ["v1"], dreams: [] };
    await away(5);
    expect(screen.queryByTestId("dream-intro")).toBeNull();
    await away(31);
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(answered()).toBe(1);
  });

  it("asks a new account that has something already, and its first steps go on once the Dream window closes", async () => {
    await show(false, "v1", true);
    fireEvent.click(screen.getByRole("button", { name: "Organize my vault" }));
    await tick(0);
    expect(onStepDone).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Not yet"));
    expect(onStepDone).toHaveBeenCalledTimes(1);
  });

  it("lets the first steps go on at once where there is nothing to tell, or no answer", async () => {
    for (const none of [{ credit: null, introduce: null, dreams: [] }, { credit: credit(), introduce: null, dreams: [] }, undefined]) {
      answers[CREDIT] = none;
      onStepDone.mockReset();
      const view = await show(false, "v1", true);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(onStepDone).toHaveBeenCalledTimes(1);
      view.unmount();
    }
  });
});

describe("the credit in Settings", () => {
  const CREDIT = "/api/v1/me/dream-credit";
  const show = async () => {
    const view = render(<DreamCreditSettings />);
    await tick(0);
    return view;
  };

  it("says what each dream used", async () => {
    const dream = { id: "a", vault: "Work", started_at: at(2, 8), status: "completed", charged: 1.5 };
    answers[CREDIT] = { credit: credit({ left: 23.5 }), introduce: [], dreams: [dream, { ...dream, id: "b", vault: null, status: "running", charged: 0 }] };
    await show();
    const rows = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(rows[0]).toMatch(/^Work.*2\$1\.50$/);
    expect(rows[1]).toBe("A deleted vaultDreaming now$0.00");
  });

  it("shows nothing where there is none, no answer, or it has closed", async () => {
    for (const none of [{ credit: null, introduce: [], dreams: [] }, undefined]) {
      answers[CREDIT] = none;
      const view = await show();
      expect(view.container.innerHTML).toBe("");
      view.unmount();
      invalidateCache();
    }
    answers[CREDIT] = { credit: credit(), introduce: [], dreams: [] };
    render(<DreamCreditSettings />).unmount();
    await tick(0);
  });
});
