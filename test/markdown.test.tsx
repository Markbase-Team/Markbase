// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Markdown } from "../src/markdown";

afterEach(cleanup);

const html = (content: string) => render(<Markdown content={content} />).container;
const lists = (content: string) =>
  [...html(content).querySelectorAll("ol")].map((ol) => ({
    start: ol.start,
    items: [...ol.children].map((li) => li.textContent?.trim()),
  }));

describe("a numbered list right under a paragraph", () => {
  it("is a list whatever number it starts at", () => {
    const reply = "**One**:\n\n1. a\n2. b\n\n**Two**:\n3. c\n4. d\n\n**Three**:\n10. e\n11) f";
    expect(lists(reply)).toEqual([
      { start: 1, items: ["a", "b"] },
      { start: 3, items: ["c", "d"] },
      { start: 10, items: ["e"] },
      { start: 11, items: ["f"] },
    ]);
    expect([...html(reply).querySelectorAll("p")].map((p) => p.textContent)).toContain("Two:");
  });

  it("keeps what belongs to an item in it", () => {
    const [ol] = html("Two:\n4. c\n   - sub\n\n   more\n5. d").querySelectorAll("ol");
    expect(ol.children).toHaveLength(2);
    expect(ol.children[0].querySelector("ul li")?.textContent).toBe("sub");
    expect(ol.children[0].textContent).toContain("more");
  });

  it("is a list inside a quote and inside another list", () => {
    expect(lists("> Two:\n> 4. c")).toEqual([{ start: 4, items: ["c"] }]);
    expect(html("- Two:\n  4. c\n  5. d").querySelectorAll("ul > li > ol > li")).toHaveLength(2);
  });

  it("is not made of a year, a number alone, a decimal or code", () => {
    for (const text of ["It came out in\n2024. It was good.", "They counted\n12.", "It weighs\n4.5 kg", "```\nTwo:\n4. c\n```"])
      expect(lists(text)).toEqual([]);
  });
});
