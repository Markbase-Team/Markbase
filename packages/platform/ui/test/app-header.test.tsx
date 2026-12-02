// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AppHeader } from "../src/app-header";

// The top bar reaches left over the rail by however wide the frame says the
// rail is (`--rail-w`, 0 with no rail), so it spans the window either way.

afterEach(() => cleanup());

describe("AppHeader", () => {
  it("reaches over the rail by the frame's rail width", () => {
    render(<AppHeader title="Connections" />);
    const bar = screen.getByRole("banner");
    expect(bar.className).toContain("ml-[calc(var(--rail-w,3rem)*-1)]");
    expect(bar.className).toContain("w-[calc(100%+var(--rail-w,3rem))]");
    expect(screen.getByText("Connections")).toBeTruthy();
  });
});
