// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { TaskView } from "marknet";
import { partsOf, type TaskState } from "marknet/tasks";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

// The tasks between a person's agents: what was asked, what came back, and stopping one.

let on = true;
vi.mock("@markbase/ui/flags", () => ({ useFlag: (name: string) => name === "marknet" && on }));
const json = vi.fn();
vi.mock("@markbase/shared/api-client", () => ({ api: { json: (...args: unknown[]) => json(...args) } }));
const { AgentTasks } = await import("../../src/ui/agent-tasks");

beforeAll(() => vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }));
beforeEach(() => {
  on = true;
  json.mockReset();
});
afterEach(cleanup);

const task = (state: TaskState, over: Partial<TaskView> = {}) =>
  ({ id: "t1", from: "claude", to: "codex", title: "Check the plan", status: { state, timestamp: new Date().toISOString() }, history: [{ messageId: "m", role: "ROLE_USER", parts: partsOf("Check the plan", [{ url: "Plan.md" }]) }], artifacts: [], ...over }) as TaskView;

async function open() {
  render(<AgentTasks />);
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

it("is not there for an account without Marknet", () => {
  on = false;
  render(<AgentTasks />);
  expect(screen.queryByRole("button")).toBeNull();
});
