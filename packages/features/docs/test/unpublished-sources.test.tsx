// @vitest-environment jsdom
import "./ui/setup";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { UnpublishedSources } from "../src/ui/publish-button";

// What the publish window says of a page the dream wrote.

const sources = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `d${i}`, title: i === 0 ? "" : `Plan ${i}` }));

describe("UnpublishedSources", () => {
  it("is not there when everything the page draws on is published", () => {
    expect(render(<UnpublishedSources sources={[]} />).container.innerHTML).toBe("");
  });

  it("names the documents, and counts the ones there is no room for", () => {
    const { rerender } = render(<UnpublishedSources sources={sources(1)} />);
    expect(screen.getByText("This page draws on a document that isn’t published.")).toBeTruthy();
    expect(screen.getByText("Untitled")).toBeTruthy();
    rerender(<UnpublishedSources sources={sources(7)} />);
    expect(screen.getByText("This page draws on 7 documents that aren’t published.")).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getByText("and 2 more")).toBeTruthy();
  });
});
