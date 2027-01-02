import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// The window never scrolls, only the panes in it. A table hidden with `sr-only`
// keeps the height of its rows, and with nothing positioned around it, it made
// the whole window scroll: the top was cut off and the rest was blank. jsdom has
// no layout, so this reads the source.

const ui = (file: string) => readFileSync(`${import.meta.dirname}/../src/ui/${file}`, "utf8");

it("clips the window to its own height", () => {
  const shell = /<div className="([^"]*h-svh[^"]*)">\s*\{\/\* The sidebar column/.exec(ui("docs-shell.tsx"))?.[1].split(" ");
  expect(shell).toEqual(expect.arrayContaining(["relative", "overflow-clip"]));
});

it("keeps the usage table for screen readers in the chart's own frame", () => {
  const chart = ui("usage-chart.tsx");
  expect(chart).toContain('<figure className="relative">');
  expect(chart).not.toMatch(/<table[^>]*sr-only/);
});
