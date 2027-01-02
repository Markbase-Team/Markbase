// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { TaskView } from "marknet";
import { partsOf, type TaskState } from "marknet/tasks";
import type { ConversationCopiesPort } from "../../src/ui/ports";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

// The tasks between a person's agents: what was asked, what came back, and stopping one.

let on = true;
vi.mock("@markbase/ui/flags", () => ({ useFlag: (name: string) => name === "marknet" && on }));
const json = vi.fn();
// Grok Bot's line under the tasks asks for itself: see grok-bot.test.tsx.
vi.mock("@markbase/shared/api-client", () => ({ api: { json: (...args: unknown[]) => (args[0] === "/api/v1/agent/grok-bot" ? Promise.reject(new Error("off")) : json(...args)) } }));
const { AgentTasks } = await import("../../src/ui/agent-tasks");

beforeAll(() => vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }));
beforeEach(() => {
  on = true;
  json.mockReset();
});
afterEach(cleanup);

const task = (state: TaskState, over: Partial<TaskView> = {}) =>
  ({ id: "t1", from: "claude", to: "codex", title: "Check the plan", status: { state, timestamp: new Date().toISOString() }, history: [{ messageId: "m", role: "ROLE_USER", parts: partsOf("Check the plan", [{ url: "Plan.md" }]) }], artifacts: [], ...over }) as TaskView;

async function open(copies?: ConversationCopiesPort) {
  render(<AgentTasks copies={copies} />);
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Tasks between your agents" })));
  await act(async () => void (await new Promise((r) => setTimeout(r, 5))));
}

it("shows who asked whom, how it stands, and everything said", async () => {
  json.mockResolvedValue({ tasks: [task("TASK_STATE_COMPLETED", { artifacts: [{ artifactId: "a", parts: partsOf("It **holds**."), sentAt: "" }, { artifactId: "n", name: "closing-note", parts: [{ data: { result: "No clash.", open: ["Who signs off?"] } }], sentAt: "" }] })] });
  await open();
  expect(screen.getByText(/Claude to Codex/).textContent).toContain("Done");
  fireEvent.click(screen.getByRole("button", { name: /Check the plan/ }));
  expect(screen.getByText("holds").tagName).toBe("STRONG");
  expect(screen.getByText("Codex's closing note").parentElement!.textContent).toContain("Who signs off?");
  expect(screen.getByText("Plan.md").tagName).toBe("CODE");
  expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
});

it("stops one that is not over, and shows how it stands then", async () => {
  json.mockResolvedValueOnce({ tasks: [task("TASK_STATE_WORKING")] }).mockResolvedValueOnce({}).mockResolvedValue({ tasks: [task("TASK_STATE_CANCELED")] });
  await open();
  fireEvent.click(screen.getByRole("button", { name: /Check the plan/ }));
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Stop" })));
  expect(json).toHaveBeenCalledWith("/api/v1/network/me/tasks/t1/cancel", { method: "POST" });
  expect(screen.getByText(/Claude to Codex/).textContent).toContain("Stopped");
});

const called = (state: TaskState, over: object = {}) =>
  task(state, { to: "grok-bot", work: { connector: "webhook", conversation: null, tries: 1, called: { bell: "h", attempt: 1, heard: null, earlier: null, reminded: false, silent: false, again: false, ...over } } });

it("says of Grok Bot only what is known: sent, at work, or no answer, which can be tried again", async () => {
  for (const [shown, said] of [
    [called("TASK_STATE_WORKING"), "Sent"],
    [called("TASK_STATE_WORKING", { heard: "2027-01-02T03:00:00Z" }), "Working"],
    [called("TASK_STATE_FAILED"), "Could not finish"],
  ] as const) {
    json.mockResolvedValue({ tasks: [shown] });
    await open();
    expect(screen.getByText(/Claude to Grok Bot/).textContent).toContain(said);
    cleanup();
  }
  json.mockResolvedValue({ tasks: [called("TASK_STATE_FAILED", { silent: true })] });
  await open();
  expect(screen.getByText(/Claude to Grok Bot/).textContent).toContain("No answer from Grok Bot");
  fireEvent.click(screen.getByRole("button", { name: /Check the plan/ }));
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Try again" })));
  expect(json).toHaveBeenCalledWith("/api/v1/network/me/tasks/t1/again", { method: "POST" });
});

it("is not there for an account without Marknet", () => {
  on = false;
  render(<AgentTasks />);
  expect(screen.queryByRole("button")).toBeNull();
});

it("keeps conversations in a vault only once that is turned on, and says when it could not be", async () => {
  json.mockResolvedValue({ tasks: [] });
  const set = vi.fn().mockResolvedValueOnce({ ok: false, error: "No room." }).mockResolvedValue({ ok: true });
  await open({ on: async () => false, set });
  const toggle = screen.getByRole("switch", { name: "Keep conversations in a vault" });
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  expect(set).not.toHaveBeenCalled();
  await act(async () => void fireEvent.click(toggle));
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  await act(async () => void fireEvent.click(toggle));
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  expect(set).toHaveBeenLastCalledWith(true);
});

it("has no such choice where the conversations are not on this computer", async () => {
  json.mockResolvedValue({ tasks: [] });
  await open();
  expect(screen.queryByRole("switch")).toBeNull();
});
