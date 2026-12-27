// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectButton } from "../src/components/connect-button";

// The authorize page's Connect button submits the approval and copies the
// first prompt. It reports nothing to Google Analytics: the server does, once
// the key is made.

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ConnectButton", () => {
  it("submits allow, copies the first prompt, and sends nothing to GA", () => {
    const gtag = vi.fn();
    vi.stubGlobal("gtag", gtag);
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const submitted: string[] = [];
    render(
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement;
          submitted.push(`${submitter.name}=${submitter.value}`);
        }}
      >
        <ConnectButton />
      </form>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(gtag).not.toHaveBeenCalled();
    expect(submitted).toEqual(["decision=allow"]);
    // The first prompt, ready to paste once they are back in their agent.
    expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/PRD/));
  });
});
