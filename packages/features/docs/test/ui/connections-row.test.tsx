// @vitest-environment jsdom
import "./setup";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeNavigation, withNavigation } from "./fakes";

// The row under a vault's file tree that opens its Connections: there while
// the flag is on and a vault is focused, gone for the shared view.

let on = true;
vi.mock("@markbase/ui/flags", () => ({ useFlag: () => on }));

const { ConnectionsRow } = await import("../../src/ui/connections-row");
const { SHARED_SCOPE } = await import("../../src/ui/scope");

beforeEach(() => {
  on = true;
});

describe("ConnectionsRow", () => {
  it("links to the focused vault's Connections", () => {
    render(withNavigation(fakeNavigation(), <ConnectionsRow vaultId="v1" />));
    expect(screen.getByRole("link", { name: "Connections" }).getAttribute("href")).toBe("/connections?vault=v1");
  });

  it("shows nothing with the flag off, no vault, or the shared view", () => {
    on = false;
    const { container } = render(withNavigation(fakeNavigation(), <ConnectionsRow vaultId="v1" />));
    on = true;
    const none = render(<ConnectionsRow vaultId={null} />);
    const shared = render(<ConnectionsRow vaultId={SHARED_SCOPE} />);
    expect(container.innerHTML).toBe("");
    expect(none.container.innerHTML).toBe("");
    expect(shared.container.innerHTML).toBe("");
  });
});
