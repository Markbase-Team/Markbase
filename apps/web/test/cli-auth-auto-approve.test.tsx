// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://markbase.so/cli-auth"}
import { cleanup, render, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GA_SIGN_UP_COOKIE } from "@markbase/shared/analytics/ga";

// The desktop sign-in's last markbase.so page finishes by itself, but not
// before Google Analytics has the new account's sign-up: leaving at once lost it.

vi.mock("next/script", () => ({ default: () => null }));
const { AutoApprove } = await import("../src/app/cli-auth/auto-approve");
const { GoogleAnalytics } = await import("../src/components/google-analytics");

interface GtagGlobals {
  dataLayer?: IArguments[];
  gtag?: () => void;
}
const w = window as Window & GtagGlobals;

/** The approve form, counting its submits. */
function page(withAnalytics: boolean) {
  const submits = vi.fn();
  const view = render(
    <>
      <form id="approve-form" onSubmit={(e) => { e.preventDefault(); submits(); }}>
        <AutoApprove formId="approve-form" />
      </form>
      {withAnalytics && <GoogleAnalytics id="G-TEST" />}
    </>,
  );
  return { submits, view };
}

afterEach(() => {
  cleanup();
  delete w.dataLayer;
  delete w.gtag;
  document.cookie = `${GA_SIGN_UP_COOKIE}=; path=/; max-age=0`;
});

describe("AutoApprove", () => {
  it("submits at once when there is nothing to report", async () => {
    const { submits } = page(true);
    await waitFor(() => expect(submits).toHaveBeenCalledTimes(1));
  });

  it("submits only after a new account's sign-up has been sent", async () => {
    document.cookie = `${GA_SIGN_UP_COOKIE}=google; path=/`;
    const { submits } = page(true);
    await waitFor(() => expect(w.dataLayer?.some((a) => a[0] === "event")).toBe(true));
    await new Promise((r) => setTimeout(r, 10));
    expect(submits).not.toHaveBeenCalled();
    const event = w.dataLayer!.find((a) => a[0] === "event")!;
    expect(event[1]).toBe("sign_up");
    (event[2] as { event_callback: () => void }).event_callback();
    await waitFor(() => expect(submits).toHaveBeenCalledTimes(1));
  });

  it("submits once when React runs its effect twice (StrictMode)", async () => {
    const submits = vi.fn();
    render(
      <StrictMode>
        <form id="approve-form" onSubmit={(e) => { e.preventDefault(); submits(); }}>
          <AutoApprove formId="approve-form" />
        </form>
      </StrictMode>,
    );
    await waitFor(() => expect(submits).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 10));
    expect(submits).toHaveBeenCalledTimes(1);
  });

  it("does nothing without its form", async () => {
    render(<AutoApprove formId="missing" />);
    await new Promise((r) => setTimeout(r, 10));
  });
});
