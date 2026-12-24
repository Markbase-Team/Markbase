import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * A program that stands in for an agent's: `body` runs once its stdin has
 * ended, with `args`, `input`, `env` and `say` (print JSON) at hand.
 */
export async function fakeProgram(name: string, body: string): Promise<string> {
  const path = join(await mkdtemp(join(tmpdir(), "fake-agent-")), name);
  await writeFile(path, `#!${process.execPath}
const fs = require("fs"), path = require("path"), env = process.env;
const args = process.argv.slice(2);
const after = (flag) => args[args.indexOf(flag) + 1];
const say = (v) => process.stdout.write(typeof v === "string" ? v : JSON.stringify(v));
let input = "";
process.stdin.on("data", (d) => (input += d)).on("end", () => { ${body} });
`);
  await chmod(path, 0o755);
  return path;
}
