import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

// The number a migration's file begins with is its key in the database's
// history. Two files with one number: the first to be applied takes it, and
// `db push` fails on the other, which holds up every deploy after it. Two PRs
// that each pick a round number get there without a merge conflict.
it("gives every migration a number of its own", () => {
  const files = readdirSync(fileURLToPath(new URL("../supabase/migrations", import.meta.url))).filter((f) => f.endsWith(".sql"));
  const version = (file) => file.split("_")[0];
  expect(files.filter((f) => files.some((other) => other !== f && version(other) === version(f)))).toEqual([]);
});
