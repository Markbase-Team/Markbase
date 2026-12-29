// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SIGNUP_SOURCE_COOKIE, serializeSource, type SignupSource } from "@markbase/shared/analytics/funnel/signup-source";
import type { MePartner } from "@markbase/shared/partners";

// A partner's link in the browser: the perk shows on the landing and at sign-in
// to a browser the link brought, and in the dashboard to an account the
// partner sent, until it is dismissed.

let me: MePartner = { partner: "hirey", requestAllowance: 5000 };
vi.mock("@markbase/ui/partner", () => ({ usePartner: () => me }));

const { PartnerAuthBanner, PartnerLandingBanner, PartnerPerkBanner, PERK_DISMISSED_KEY, useArrivedPartner } = await import(
  "../src/components/partner"
);

function source(utm_source: string): string {
  const s: SignupSource = {
    referrer: "",
    landing_path: "/",
    utm_source,
    utm_medium: "",
    utm_campaign: "",
    utm_term: "",
    utm_content: "",
    first_seen_at: "2026-12-16T00:00:00.000Z",
  };
  return serializeSource(s);
}

// Node's own localStorage stands in front of jsdom's and has nothing behind it,
// so the test brings one in memory, and swaps in one that refuses.
interface TestStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
const memory = new Map<string, string>();
const storage: TestStorage = {
  getItem: (k: string) => memory.get(k) ?? null,
  setItem: (k: string, v: string) => {
    memory.set(k, v);
  },
};
const refusing: TestStorage = {
  getItem: (): string | null => {
    throw new Error("denied");
  },
  setItem: (): void => {
    throw new Error("denied");
  },
};
const useStorage = (s: TestStorage) => Object.defineProperty(window, "localStorage", { value: s, configurable: true });

function clearCookie() {
  document.cookie = `${SIGNUP_SOURCE_COOKIE}=; Max-Age=0; Path=/`;
}

beforeEach(() => {
  me = { partner: "hirey", requestAllowance: 5000 };
  window.history.replaceState(null, "", "/");
  clearCookie();
  memory.clear();
  useStorage(storage);
});
afterEach(() => cleanup());

function Arrived() {
  return <p>{useArrivedPartner() ?? "none"}</p>;
}

describe("useArrivedPartner", () => {
  it("reads the partner from the link the browser is on", () => {
    window.history.replaceState(null, "", "/?utm_source=Hirey");
    render(<Arrived />);
    expect(screen.getByText("hirey")).toBeTruthy();
  });

  it("ignores a tag the source cookie kept from an earlier visit", () => {
    window.history.replaceState(null, "", "/");
    document.cookie = `${SIGNUP_SOURCE_COOKIE}=${source("hirey")}; Path=/`;
    render(<Arrived />);
    expect(screen.getByText("none")).toBeTruthy();
  });

  it("is no partner for any other tag, or none", () => {
    window.history.replaceState(null, "", "/?utm_source=reddit");
    document.cookie = `${SIGNUP_SOURCE_COOKIE}=${source("newsletter")}; Path=/`;
    render(<Arrived />);
    expect(screen.getByText("none")).toBeTruthy();
    cleanup();
    clearCookie();
    render(<Arrived />);
    expect(screen.getByText("none")).toBeTruthy();
  });
});

describe("the landing and sign-in banners", () => {
  it("show the perk, the landing's with a way to sign up", () => {
    window.history.replaceState(null, "", "/?utm_source=hirey");
    render(<PartnerLandingBanner />);
    expect(screen.getByRole("note").textContent).toContain("For Hirey members: Get up to 5,000 free requests, and an extra $25 for dreams.");
    expect(screen.getByRole("link", { name: "Sign up" }).getAttribute("href")).toBe("/signup?utm_source=hirey");
    cleanup();
    render(<PartnerAuthBanner />);
    expect(screen.getByRole("note").textContent).toBe("For Hirey members: Get up to 5,000 free requests, and an extra $25 for dreams.");
  });

  it("show nothing to a browser no partner sent", () => {
    const { container } = render(
      <>
        <PartnerLandingBanner />
        <PartnerAuthBanner />
      </>
    );
    expect(container.innerHTML).toBe("");
  });
});

describe("the dashboard banner", () => {
  it("shows the perk until dismissed, and stays dismissed", () => {
    render(<PartnerPerkBanner />);
    expect(screen.getByRole("note")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Dismiss"));
    expect(screen.queryByRole("note")).toBeNull();
    expect(memory.get(PERK_DISMISSED_KEY)).toBe("1");
    cleanup();
    render(<PartnerPerkBanner />);
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("shows nothing to an account no partner sent", () => {
    me = { partner: null, requestAllowance: null };
    render(<PartnerPerkBanner />);
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("still shows, and dismisses, where storage refuses", () => {
    useStorage(refusing);
    render(<PartnerPerkBanner />);
    act(() => {
      fireEvent.click(screen.getByLabelText("Dismiss"));
    });
    expect(screen.queryByRole("note")).toBeNull();
  });
});
