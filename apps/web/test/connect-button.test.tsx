// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectButton } from "../src/components/connect-button";

// The authorize page's Connect button reports the connector to Google
// Analytics as it is pressed, and still submits the approval.

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ConnectButton", () => {
  it("reports connect_agent with the connector's name, and submits allow", () => {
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
        <ConnectButton agent="Claude" />
      </form>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(gtag).toHaveBeenCalledWith("event", "connect_agent", { via: "connector", agent: "Claude" });
    expect(submitted).toEqual(["decision=allow"]);
    // The first prompt, ready to paste once they are back in their agent.
    expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/PRD/));
  });
});
