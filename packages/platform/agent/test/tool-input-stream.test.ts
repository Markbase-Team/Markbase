import { describe, expect, it } from "vitest";
import { createTransformStreamState } from "../src/providers/claude/stream/toolInputStreamState";

// A file Claude writes is shown as it is written, so its text has to come out
// of JSON that has not ended yet.

const FILE = "# Launch plan\n\nWe say \"hi\" to 80 people on March 1 \u2014 then ship.\n".repeat(40);

function stream(name: string, input: object, size: number) {
  const state = createTransformStreamState();
  state.registerToolUse(null, 0, { id: "t1", name, input: {} });
  const json = JSON.stringify(input).replace(/\u2014/g, "\\u2014");
  const seen: { file_path?: string; content?: string; command?: string }[] = [];
  for (let i = 0; i < json.length; i += size) {
    const out = state.applyInputJsonDelta(null, 0, json.slice(i, i + size));
    if (out) seen.push(out.input);
  }
  return seen;
}

describe("a tool's input while it streams", () => {
  it.each([1, 7, 64])("shows a file's text as it is written, and all of it at the end (%i at a time)", (size) => {
    const seen = stream("Write", { file_path: "/v/Launch plan.md", content: FILE }, size);
    const texts = seen.flatMap((s) => (s.content === undefined ? [] : [s.content]));
    expect(texts.length).toBeGreaterThan(10);
    for (const text of texts) expect(FILE.startsWith(text)).toBe(true);
    expect(texts.at(-1)).toBe(FILE);
    // The path is never half a path.
    for (const s of seen) expect([undefined, "/v/Launch plan.md"]).toContain(s.file_path);
  });

  it("does not send a long file whole for every word", () => {
    const long = "word ".repeat(5_000);
    expect(stream("Write", { file_path: "/v/a.md", content: long }, 5).length).toBeLessThan(500);
  });

  it("keeps half a command to itself", () => {
    const seen = stream("Bash", { command: "rm -rf build && npm run build" }, 3);
    for (const s of seen) expect([undefined, "rm -rf build && npm run build"]).toContain(s.command);
  });
});
