// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://markbase.so/cli-auth"}
import { cleanup, render, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

// The desktop sign-in's last markbase.so page finishes by itself, at once:
// the server reports a new account to Google Analytics, so nothing waits.

const { AutoApprove } = await import("../src/app/cli-auth/auto-approve");

afterEach(() => cleanup());

describe("AutoApprove", () => {
  it("submits the approve form at once", async () => {
    const submits = vi.fn();
    render(
      <form id="approve-form" onSubmit={(e) => { e.preventDefault(); submits(); }}>
        <AutoApprove formId="approve-form" />
      </form>,
    );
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
