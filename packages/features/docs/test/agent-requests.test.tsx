// @vitest-environment jsdom
import "./ui/setup";
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { askAgent, useAgentRequests } from "../src/ui/agent-requests";

// A message for the agent from outside its composer waits for a chat that can
// run it, and is handed over once.

function Chat({ take }: { take: ((message: string) => void) | null }) {
  useAgentRequests(take);
  return null;
}

describe("useAgentRequests", () => {
  it("keeps a message until a chat that can run it opens, then hands it over once", () => {
    askAgent("Fix the price.");
    render(<Chat take={null} />);
    const take = vi.fn();
    const first = render(<Chat take={take} />);
    expect(take.mock.calls).toEqual([["Fix the price."]]);

    // Only one chat takes a message: the one that was open first.
    const second = vi.fn();
    render(<Chat take={second} />);
    askAgent("And the date.");
    expect(take).toHaveBeenLastCalledWith("And the date.");
    expect(second).not.toHaveBeenCalled();

    first.unmount();
    askAgent("One more.");
    expect(second.mock.calls).toEqual([["One more."]]);
    expect(take).toHaveBeenCalledTimes(2);
  });
});
