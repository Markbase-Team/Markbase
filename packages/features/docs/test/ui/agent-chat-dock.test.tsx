// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ChatTurn, StreamChunk } from "@markbase/agent";
import type { AgentFile, AgentPort } from "../../src/ui/ports";
import { clearCurrentSession, setCurrentSession } from "../../src/ui/agent-session-store";

// A conversation in the agent panel: what is said and done on both sides, and
// what a person can do while the agent works.

let agent: AgentPort;
vi.mock("../../src/ui/ports", async (real) => ({ ...(await real<typeof import("../../src/ui/ports")>()), useDocsPorts: () => ({ agent, links: { openExternal: () => {} } }) }));
const said = vi.fn();
vi.mock("sonner", () => ({ toast: { error: (why: string) => said(why) } }));
const { AgentChatDock } = await import("../../src/ui/agent-chat-dock");

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollTo ??= () => {};
  // jsdom has no way to read a file as every browser does.
  Blob.prototype.arrayBuffer ??= async () => new ArrayBuffer(0);
});
afterEach(() => {
  cleanup();
  clearCurrentSession("v1");
});

const plan = "/Users/jo/Acme/Launch plan.md";

async function draw({ transcript = null as ChatTurn[] | null, ...props }: { transcript?: ChatTurn[] | null; selection?: { quote: string }; onOpenFile?: (path: string) => void } = {}) {
  let hear: (c: StreamChunk) => void = () => {};
  let finish: (r: { ok: boolean; error?: string }) => void = () => {};
  let grow: (id: string) => void = () => {};
  const start = vi.fn(async (_id: string, _params: { prompt: string; files?: AgentFile[] }): Promise<{ ok: boolean; error?: string }> => ({ ok: true }));
  const cancel = vi.fn();
  agent = {
    signIn: { status: async () => ({ loggedIn: true }), onEvent: () => () => {} },
    chat: {
      start,
      cancel,
      close() {},
      onChunk: (_: string, cb: typeof hear) => ((hear = cb), () => {}),
      onEnd: (_: string, cb: typeof finish) => ((finish = cb), () => {}),
    },
    sessions: { list: async () => [], get: async () => null, save: async () => {}, transcript: async () => transcript && [...transcript], onGrown: (cb: typeof grow) => ((grow = cb), () => {}) },
  } as unknown as AgentPort;
  render(<AgentChatDock vaultId="v1" agentName="Claude Code" {...props} />);
  await act(async () => {});
  return {
    start,
    cancel,
    say: (...chunks: StreamChunk[]) => act(async () => chunks.forEach((c) => hear(c))),
    end: (r: { ok: boolean; error?: string } = { ok: true }) => act(async () => finish(r)),
    grown: (id: string) => act(async () => grow(id)),
    asked: () => start.mock.calls.map(([, p]) => p.prompt),
  };
}
const box = () => screen.getByRole("textbox") as HTMLTextAreaElement;
async function type(text: string, key: object = { key: "Enter" }) {
  fireEvent.change(box(), { target: { value: text } });
  await act(async () => void fireEvent.keyDown(box(), key));
}

it("folds the steps into one line in words, and keeps the answer in view", async () => {
  const onOpenFile = vi.fn();
  const { say, end } = await draw({ onOpenFile });
  await type("Move the launch");
  await say(
    { type: "thinking", content: "The date moved." },
    { type: "tool_use", id: "1", name: "Read", input: { file_path: plan } },
    { type: "tool_result", id: "1", content: "We launch on January 13." },
    { type: "tool_use", id: "2", name: "Edit", input: { file_path: plan } }
  );
  expect(screen.getByText("Editing Launch plan")).toBeTruthy();
  expect(screen.queryByText("The date moved.")).toBeNull();
  await say({ type: "tool_result", id: "2", content: "Updated." }, { type: "text", content: "Now it is **January 20**." });
  await end();
  expect(screen.getByText("January 20").tagName).toBe("STRONG");
  fireEvent.click(screen.getByRole("button", { name: "Read 1 file, made 1 edit" }));
  expect(screen.getByText("The date moved.")).toBeTruthy();
  // The document opens from its step; what came back is a click further.
  fireEvent.click(screen.getAllByRole("button", { name: "Launch plan" })[0]);
  expect(onOpenFile).toHaveBeenCalledWith(plan, { newTab: false });
  expect(screen.queryByText("We launch on January 13.")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Details: Read Launch plan" }));
  expect(screen.getByText("We launch on January 13.")).toBeTruthy();
});

it("queues what is sent during a run, in order, and each can be taken back", async () => {
  const { end, asked } = await draw();
  await type("One");
  await type("Two");
  await type("Three");
  await type("Four");
  expect(asked()).toEqual(["One"]);
  fireEvent.click(screen.getByRole("button", { name: "Remove queued message Three" }));
  await end();
  expect(asked()).toEqual(["One", "Two"]);
  await end();
  expect(asked()).toEqual(["One", "Two", "Four"]);
  expect(screen.queryByRole("button", { name: /Remove queued/ })).toBeNull();
});

it("stops on Escape, drops the queue, and does not say that a step cut short was done", async () => {
  const { say, cancel, asked } = await draw();
  await type("One");
  await type("Two");
  await say({ type: "tool_use", id: "1", name: "Edit", input: { file_path: plan } });
  await act(async () => void fireEvent.keyDown(box(), { key: "Escape" }));
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(asked()).toEqual(["One"]);
  expect(screen.getByText("One")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Stopped" }));
  expect(screen.getByText("· stopped")).toBeTruthy();
});

it("does not send on the Enter that ends a word in Chinese, nor on Shift+Enter", async () => {
  const { start } = await draw();
  await type("你好", { key: "Enter", isComposing: true });
  await type("你好", { key: "Enter", keyCode: 229 });
  await type("你好", { key: "Enter", shiftKey: true });
  expect(start).not.toHaveBeenCalled();
  expect(box().value).toBe("你好");
});

it("sends the selected text with the message, once, and shows only the message", async () => {
  const { asked, end } = await draw({ selection: { quote: "We launch on January 13." } });
  await type("Is this right?");
  await end();
  await type("Sure?");
  expect(asked()[0]).toBe("The user highlighted this text:\n\n> We launch on January 13.\n\nIs this right?");
  expect(asked()[1]).toBe("Sure?");
  expect(screen.queryByText(/The user highlighted/)).toBeNull();
});

describe("files", () => {
  const given = (...names: string[]) => names.map((name) => new File(["abc"], name));
  const drop = (files: File[]) => act(async () => void fireEvent.drop(screen.getByTestId("file-drop"), { dataTransfer: { types: ["Files"], files } }));
  const sent = (start: Awaited<ReturnType<typeof draw>>["start"]) => start.mock.calls.map(([, p]) => p.files?.map((f) => f.name));

  it("dropped on the panel, go with the next message and no other", async () => {
    const { start, end } = await draw();
    await drop(given("Budget.xlsx", "Notes.docx"));
    fireEvent.click(screen.getByRole("button", { name: "Remove Notes.docx" }));
    await act(async () => {});
    await type("Read this");
    expect(sent(start)).toEqual([["Budget.xlsx"]]);
    expect(screen.queryByTestId("held-files")).toBeNull();
    // It stays in the conversation, with the words.
    expect(screen.getByText("Budget.xlsx")).toBeTruthy();
    await end();
    await type("And now?");
    expect(sent(start)).toEqual([["Budget.xlsx"], undefined]);
  });

  it("are a message by themselves, and wait in the queue with it", async () => {
    const { start, end } = await draw();
    await type("One");
    await drop(given("Budget.xlsx"));
    await type("", { key: "Enter" });
    expect(screen.getByRole("button", { name: "Remove queued message Budget.xlsx" })).toBeTruthy();
    await end();
    expect(sent(start)).toEqual([undefined, ["Budget.xlsx"]]);
  });

  it("come back to the box with the words when the message could not be sent", async () => {
    const { start } = await draw();
    start.mockResolvedValueOnce({ ok: false, error: "claude-not-connected" });
    await drop(given("Budget.xlsx"));
    await type("Read this");
    expect(within(screen.getByTestId("held-files")).getByText("Budget.xlsx")).toBeTruthy();
    expect(box().value).toBe("Read this");
  });

  it("are ten at the most, and a folder is not one", async () => {
    await draw();
    const folder = new File([], "Photos");
    folder.slice = () => ({ arrayBuffer: () => Promise.reject(new Error("not readable")) }) as unknown as Blob;
    await drop([folder]);
    await vi.waitFor(() => expect(screen.queryByTestId("held-files")).toBeNull());
    expect(said).toHaveBeenLastCalledWith(expect.stringContaining("Photos is a folder"));
    await drop(given(...Array.from({ length: 12 }, (_, i) => `${i}.txt`)));
    await vi.waitFor(() => expect(within(screen.getByTestId("held-files")).getAllByRole("button")).toHaveLength(10));
    expect(said).toHaveBeenLastCalledWith("A message can have up to 10 files.");
  });
});

it("goes on from a transcript whose turns are numbered as ours could be", async () => {
  setCurrentSession("v1", { recordId: "r", providerSessionId: "p", createdAt: "2026-12-31T00:00:00Z", firstPrompt: "Old" });
  const transcript: ChatTurn[] = ["Old question", "Old answer", "Later question", "Later answer"].map((text, i) => ({
    id: `t${i + 1}`,
    role: i % 2 ? "assistant" : "user",
    blocks: [{ kind: "text", text }],
  }));
  const { say, end } = await draw({ transcript });
  expect(screen.getByText("Later answer")).toBeTruthy();
  await type("And now?");
  await say({ type: "text", content: "New answer" });
  await end();
  for (const text of ["Old question", "Old answer", "Later question", "Later answer", "And now?", "New answer"]) expect(screen.getByText(text)).toBeTruthy();
});

it("shows a failure in words, inside the answer or after it", async () => {
  const { say, end } = await draw();
  await type("One");
  await say({ type: "notice", content: "Context is nearly full.", level: "warning" }, { type: "error", content: "Something odd" });
  await end({ ok: false, error: "The run died" });
  expect(screen.getByText("Context is nearly full.")).toBeTruthy();
  expect(screen.getByText("Something odd")).toBeTruthy();
  expect(screen.getByText("The run died")).toBeTruthy();
  expect(within(document.body).queryByRole("status")).toBeNull();
});

describe("an answer from another agent", () => {
  const wake = "[Marknet] Codex answered\nAbout the task you sent.\n\nThe dates **clash**.";

  it("is shown as what it is, and the conversation goes on with it", async () => {
    const { say, end, asked } = await draw();
    await type("Ask Codex");
    await say({ type: "text", content: "Sent." });
    await end();
    await say({ type: "user_message_start", itemId: "w1", content: wake });
    expect(screen.queryByText("clash")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Codex answered" }));
    expect(screen.getByText("clash").tagName).toBe("STRONG");
    // Its turn is under way: what is typed now waits for it.
    await type("And then?");
    expect(asked()).toEqual(["Ask Codex"]);
    await say({ type: "text", content: "Codex found a clash." });
    await end();
    expect(screen.getByText("Codex found a clash.")).toBeTruthy();
    expect(asked()).toEqual(["Ask Codex", "And then?"]);
  });

  it("is there when the conversation went on with no panel open on it", async () => {
    const turns: ChatTurn[] = [{ id: "t1", role: "user", blocks: [{ kind: "text", text: "Ask Codex" }] }];
    setCurrentSession("v1", { recordId: "s1", providerSessionId: "s1", createdAt: "", firstPrompt: "Ask Codex" });
    const { grown } = await draw({ transcript: turns });
    turns.push({ id: "t2", role: "user", blocks: [{ kind: "wake", headline: "Codex answered", text: "They clash." }] });
    await grown("another");
    expect(screen.queryByTestId("from-another-agent")).toBeNull();
    await grown("s1");
    expect(screen.getByTestId("from-another-agent").textContent).toBe("Codex answered");
  });
});
