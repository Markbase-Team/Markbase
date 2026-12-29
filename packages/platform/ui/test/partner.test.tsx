// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MePartner } from "@markbase/shared/partners";

// The account's partner in the UI: one request, read as no partner until it
// answers and if it fails; and the banner that names the perk.

let answer: Promise<Partial<MePartner>>;
let peeked: MePartner | undefined;
const asked: string[] = [];
vi.mock("../src/app-cache", () => ({
  cachedGet: (url: string) => {
    asked.push(url);
    return answer;
  },
  peekGet: () => peeked,
}));

const { PARTNER_URL, usePartner } = await import("../src/partner");
const { PartnerBanner, partnerPerk } = await import("../src/partner-banner");

beforeEach(() => {
  asked.length = 0;
  peeked = undefined;
  answer = Promise.resolve({ partner: "hirey", requestAllowance: 5000 });
});
afterEach(() => cleanup());

function Who() {
  const { partner, requestAllowance } = usePartner();
  return <p>{partner ? `${partner} ${requestAllowance}` : "none"}</p>;
}

describe("usePartner", () => {
  it("is no partner until the answer comes, then the partner", async () => {
    render(<Who />);
    expect(screen.getByText("none")).toBeTruthy();
    expect(await screen.findByText("hirey 5000")).toBeTruthy();
    expect(asked).toEqual([PARTNER_URL]);
  });

  it("starts from an answer already asked for", () => {
    peeked = { partner: "hirey", requestAllowance: 5000 };
    answer = new Promise(() => {});
    render(<Who />);
    expect(screen.getByText("hirey 5000")).toBeTruthy();
  });

  it("stays no partner when the answer is empty, or fails", async () => {
    answer = Promise.resolve({});
    render(<Who />);
    await Promise.resolve();
    expect(screen.getByText("none")).toBeTruthy();
    cleanup();
    answer = Promise.reject(new Error("down"));
    render(<Who />);
    await Promise.resolve();
    expect(screen.getByText("none")).toBeTruthy();
  });

  it("ignores an answer that lands after unmounting", async () => {
    let land: (v: MePartner) => void = () => {};
    answer = new Promise((r) => (land = r));
    const { unmount } = render(<Who />);
    unmount();
    land({ partner: "hirey", requestAllowance: 5000 });
    await Promise.resolve();
  });
});

describe("PartnerBanner", () => {
  it("names the partner and the perk", () => {
    expect(partnerPerk("hirey")).toBe("Get up to 5,000 free requests, and an extra $25 for dreams.");
    render(<PartnerBanner partner="hirey" action={<a href="/signup">Sign up</a>} className="rounded-lg" />);
    const note = screen.getByRole("note");
    expect(note.textContent).toBe("For Hirey members: Get up to 5,000 free requests, and an extra $25 for dreams.Sign up");
    expect(note.className).toContain("rounded-lg");
    expect(screen.queryByLabelText("Dismiss")).toBeNull();
  });

  it("offers a close button when it can be dismissed", () => {
    const onDismiss = vi.fn();
    render(<PartnerBanner partner="hirey" onDismiss={onDismiss} />);
    fireEvent.click(screen.getByLabelText("Dismiss"));
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});
