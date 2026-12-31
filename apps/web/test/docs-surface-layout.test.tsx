// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// Chrome on a Mac slides the page's contents when they are pulled past the
// edge, and leaves what is fixed in place. The rail is fixed, so the documents
// have to be too, or the two come apart with a blank column between them.
// jsdom lays nothing out, so this holds the classes that do it.

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@markbase/docs/ui", () => ({
  DocsShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  EmbedModeProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  browserDocsPorts: {},
}));

const { DocsSurface } = await import("../src/components/docs-surface");

afterEach(() => cleanup());

function surface(embed: boolean): string[] {
  render(<DocsSurface userId="u1" userName="Ada" embed={embed} hostedAgent={false}>documents</DocsSurface>);
  return [...screen.getByText("documents").classList];
}

describe("where the documents surface sits", () => {
  it("is fixed beside the rail, and the whole width of a phone", () => {
    expect(surface(false)).toEqual(expect.arrayContaining(["fixed", "inset-y-0", "right-0", "left-0", "md:left-(--sidebar-width-icon)"]));
  });

  it("starts at the window's edge inside a card, where there is no rail", () => {
    const classes = surface(true);
    expect(classes).toEqual(expect.arrayContaining(["fixed", "left-0"]));
    expect(classes).not.toContain("md:left-(--sidebar-width-icon)");
  });
});
