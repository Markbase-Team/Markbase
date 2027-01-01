import { expect, it } from "vitest";
import { TOOL_SERVER_NAME } from "marknet/prompts";
import { stepFile, stepLine, stepsLine, type AgentStep } from "../../src/ui/agent-steps";

// What an agent did, in a person's words: agent-steps.ts.

const step = (name: string, input: Record<string, unknown> = {}, state: AgentStep["state"] = "done"): AgentStep => ({ name, input, state });
const said = (s: AgentStep) => {
  const { verb, what, ending } = stepLine(s);
  return [verb, what, ending].filter(Boolean).join(" ");
};
const plan = { file_path: "/Users/jo/Acme/Knowledge/Launch plan.md" };

it("names the document, not the path", () => {
  expect(said(step("Read", plan))).toBe("Read Launch plan");
  expect(said(step("Edit", plan, "running"))).toBe("Editing Launch plan");
  expect(said(step("Write", plan))).toBe("Wrote Launch plan");
});

it("does not say that a step which failed or was cut short was done", () => {
  expect(said(step("Edit", plan, "failed"))).toBe("Editing Launch plan · failed");
  expect(said(step("Write", plan, "stopped"))).toBe("Writing Launch plan · stopped");
});

it("puts every other tool in words", () => {
  expect(said(step("Grep", { pattern: "launch", path: "/Users/jo/Acme" }))).toBe("Looked for “launch”");
  expect(said(step("Glob", { pattern: "*" }))).toBe("Looked through the files");
  expect(said(step("WebSearch", { query: "beta launches" }))).toBe("Searched the web for “beta launches”");
  expect(said(step("WebFetch", { url: "https://www.example.com/a/b" }))).toBe("Read example.com");
  expect(said(step("WebFetch", { url: "example" }))).toBe("Read example");
  expect(said(step("Bash", { command: "ls -la", description: "List the files" }))).toBe("Ran: List the files");
  expect(said(step("Bash", { command: "ls -la" }))).toBe("Ran a command");
  expect(said(step("TodoWrite"))).toBe("Planned the next steps");
  expect(said(step("Task", { description: "Check the dates" }))).toBe("Asked a helper: Check the dates");
  expect(said(step("mcp__claude_ai_Google_Drive__read_file"))).toBe("Used Google Drive");
  expect(said(step("mcp__markbase__docs_createDoc", { title: "Beta FAQ" }))).toBe("Wrote Beta FAQ");
  expect(said(step("mcp__markbase__docs_readDoc", { id: "d1" }))).toBe("Read a document");
});

it("has a file to open only where one was read or changed", () => {
  expect(stepFile(step("Read", plan))).toBe(plan.file_path);
  expect(stepFile(step("Grep", { path: "/Users/jo/Acme" }))).toBeNull();
});

it("sums a run up, each file once", () => {
  const notes = { file_path: "/a/Notes.md" };
  expect(stepsLine([step("Grep", { pattern: "x" }), step("Read", plan), step("Read", plan), step("Read", notes), step("Edit", plan), step("Edit", plan)])).toBe(
    "Searched the files, read 2 files, made 2 edits"
  );
  expect(stepsLine([step("Read", plan), step("Edit", plan, "failed")])).toBe("Read 1 file, 1 failed");
  expect(stepsLine([step("Read", plan, "stopped")])).toBe("Stopped");
  expect(stepsLine([])).toBe("Thought about it");
});

it("says what is going on while it is", () => {
  expect(stepsLine([step("Read", plan), step("Edit", plan, "running")])).toBe("Editing Launch plan");
});

it("says which agent was asked over Marknet", () => {
  const send = step(`mcp__${TOOL_SERVER_NAME}__send`, { to: "codex", text: "Check the plan" });
  expect(stepLine(send)).toEqual({ verb: "Asked", what: "Codex", ending: "" });
  expect(stepsLine([send])).toBe("Asked another agent");
  expect(stepsLine([{ ...send, state: "running" }])).toBe("Asking Codex");
});

it("says that an earlier conversation was looked for and read", () => {
  const tool = (name: string, input = {}) => step(`mcp__${TOOL_SERVER_NAME}__${name}`, input);
  expect(said(tool("sessions_find", { query: "launch" }))).toBe("Looked for “launch”");
  expect(said(tool("sessions_find"))).toBe("Looked through earlier conversations");
  expect(said(tool("sessions_read", { session: "1" }))).toBe("Read an earlier conversation");
});
