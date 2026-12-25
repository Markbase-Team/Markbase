// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { AgentSignInEvent } from "@markbase/docs/ui/ports";
import type { ClaudeAuthStatus } from "../src/preload";
import { ClaudeAccount } from "../src/renderer/dashboard/claude-account";

// Settings › Claude, over a fake of the bridge: who is signed in, and in and out.

afterEach(cleanup);

function draw(first: ClaudeAuthStatus) {
  let now = first;
  let emit: (e: AgentSignInEvent) => void = () => {};
  const claude = {
    status: vi.fn(async () => now),
    logout: vi.fn(async () => {
      now = { loggedIn: false };
      return { ok: true };
    }),
    start: vi.fn(),
    submitCode: vi.fn(),
    cancel: vi.fn(),
    onEvent: (cb: (e: AgentSignInEvent) => void) => {
      emit = cb;
      return () => {};
    },
  };
  render(<ClaudeAccount claude={claude} openExternal={() => {}} />);
  return { claude, finish: (s: ClaudeAuthStatus) => act(async () => ((now = s), emit({ type: "done", ok: true }))) };
}

it("says who is signed in, and signs out", async () => {
  const { claude } = draw({ loggedIn: true, email: "ada@example.com", subscriptionType: "max" });
  expect(await screen.findByText(/Signed in as ada@example.com, Claude max plan/)).toBeTruthy();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Sign out of Claude" })));
  expect(claude.logout).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "Sign in to Claude" })).toBeTruthy();
});

it("signs in in the page, and then says who", async () => {
  const { claude, finish } = draw({ loggedIn: false });
  fireEvent.click(await screen.findByRole("button", { name: "Sign in to Claude" }));
  fireEvent.click(screen.getByText("Claude plan"));
  expect(claude.start).toHaveBeenCalledWith("subscription");
  await finish({ loggedIn: true, email: "ada@example.com" });
  expect(await screen.findByText(/Signed in as ada@example.com/)).toBeTruthy();
});
