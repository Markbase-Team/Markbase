import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// This package is to be anyone's: it may not lean on the product it grew up in.

const SRC = join(__dirname, "../src");
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));

describe("the open package", () => {
  it("imports only itself, Node and the A2A kit", () => {
    const imported = files(SRC).flatMap((f) => [...readFileSync(f, "utf8").matchAll(/(?:from|import\(|import)\s*"([^"]+)"/g)].map((m) => m[1]));
    expect(imported.length).toBeGreaterThan(20);
    expect(imported.filter((s) => !/^(\.{1,2}\/|node:|@a2a-js\/sdk(\/|$))/.test(s))).toEqual([]);
  });

  it("names no product it grew up in", () => {
    expect(files(SRC).filter((f) => /markbase/i.test(readFileSync(f, "utf8").replace(/^\/\/.*$/gm, "")))).toEqual([]);
  });

  it("keeps what a page reads free of Node", () => {
    for (const f of ["prompts.ts", "tasks.ts"]) expect(readFileSync(join(SRC, f), "utf8"), f).not.toMatch(/"(node:|@a2a-js)/);
  });
});
