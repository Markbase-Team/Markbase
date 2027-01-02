import { expect, it } from "vitest";
import { parseTranscript } from "../src/sessions/transcript";

const said = (type: "user" | "assistant", content: unknown) => JSON.stringify({ type, message: { role: type, content } });
const text = (t: string) => [{ type: "text", text: t }];

it("does not show what the CLI writes at a stop as the person's message", () => {
  const turns = parseTranscript(
    [
      said("user", "Write a plan"),
      said("assistant", text("On it")),
      said("user", text("[Request interrupted by user]")),
      said("user", "[Request interrupted by user for tool use]"),
      said("user", "Why do I see [Request interrupted by user]?"),
    ].join("\n")
  );
  expect(turns.map((t) => [t.role, t.blocks])).toEqual([
    ["user", [{ kind: "text", text: "Write a plan" }]],
    ["assistant", [{ kind: "text", text: "On it" }]],
    ["user", [{ kind: "text", text: "Why do I see [Request interrupted by user]?" }]],
  ]);
});
