import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The site's fonts are files in the repo. `next/font/google` downloads its
// fonts during the build, so a build that missed Vercel's cache asked Google,
// and failed whenever Google did not answer. This keeps it from coming back.

const SRC = join(__dirname, "..", "src");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

describe("fonts", () => {
  it("are never fetched from Google at build time", () => {
    const fetching = sources(SRC).filter((f) => readFileSync(f, "utf8").includes("next/font/google"));
    expect(fetching).toEqual([]);
  });

  it("are files next to the code that loads them", () => {
    const loaded = sources(SRC).flatMap((f) =>
      [...readFileSync(f, "utf8").matchAll(/src: "(\.\/fonts\/[^"]+)"/g)].map((m) => join(f, "..", m[1]))
    );
    expect(loaded.length).toBe(4);
    for (const file of loaded) expect(statSync(file).size).toBeGreaterThan(10_000);
  });
});
