// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { StreamChunk } from "@markbase/agent";
import type { HostedAllowance } from "@markbase/shared/docs";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { AgentPort } from "../../src/ui/ports";
import { fakeSignIn, withPorts } from "./fakes";

// The first screen, the text as the agent writes it, and the panel that sends
// what was asked and offers what to do next.

const track = vi.fn();
vi.mock("../../src/funnels", () => ({ docsFunnel: { track: (...a: [string, string, object?]) => track(...a) } }));
const { FirstAsk, FirstChangeInView, FirstDraft, FirstFailed } = await import("../../src/ui/first-ask");
const { AgentChatDock } = await import("../../src/ui/agent-chat-dock");
const { askForDocument, dropFirstDocument, firstDocumentOpened } = await import("../../src/ui/first-document");

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
beforeEach(() => {
  track.mockReset();
  dropFirstDocument();
});

type Start = (id: string, arg: { prompt: string; message: string; resume?: string }) => Promise<{ ok: boolean; error?: string }>;
function agentPort(loggedIn: boolean, start = vi.fn<Start>(async () => ({ ok: true }))) {
  const signIn = fakeSignIn(loggedIn);
  let chunk: (c: StreamChunk) => void = () => {};
  let end: (r: { ok: boolean }) => void = () => {};
  const agent = {
    signIn,
    chat: {
      start,
      cancel: vi.fn(),
      close: vi.fn(),
      onChunk: (_: string, cb: typeof chunk) => ((chunk = cb), () => {}),
      onEnd: (_: string, cb: typeof end) => ((end = cb), () => {}),
    },
    sessions: { list: async () => [], get: async () => null, save: async () => {}, transcript: async () => null },
  } as unknown as AgentPort;
  return { agent, signIn, start, say: (...cs: StreamChunk[]) => act(() => cs.forEach((c) => chunk(c))), finish: () => act(() => end({ ok: true })) };
}
const type = (text: string) => fireEvent.change(screen.getByRole("textbox"), { target: { value: text } });

it("signed in: asks at once, with nothing to choose or connect", async () => {
  const { agent } = agentPort(true);
  const onAsk = vi.fn();
  render(withPorts({ agent }, <FirstAsk vaultId="v" onAsk={onAsk} onEmptyPage={() => {}} />));
  await screen.findByText("Claude is signed in on this Mac");
  fireEvent.click(screen.getByText("Plan a launch"));
  fireEvent.click(screen.getByRole("button", { name: "Ask Claude" }));
  expect(onAsk).toHaveBeenCalledWith("Plan a beta launch for March");
});

it("signed out: the sign-in opens, and what they asked goes on by itself after it", async () => {
  const { agent, signIn } = agentPort(false);
  const onAsk = vi.fn();
  render(withPorts({ agent }, <FirstAsk vaultId="v" onAsk={onAsk} onEmptyPage={() => {}} />));
  await screen.findByText(/You sign in to Claude once/);
  type("A spec");
  fireEvent.click(screen.getByRole("button", { name: "Ask Claude" }));
  expect(await screen.findByRole("dialog")).toBeTruthy();
  expect(onAsk).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Claude plan"));
  act(() => signIn.emit({ type: "done", ok: true }));
  await waitFor(() => expect(onAsk.mock.calls).toEqual([["A spec"]]));
});

it("given up on, the sign-in sends nothing when they sign in some other way later", async () => {
  const { agent, signIn } = agentPort(false);
  const onAsk = vi.fn();
  render(withPorts({ agent }, <FirstAsk vaultId="v" onAsk={onAsk} onEmptyPage={() => {}} />));
  await screen.findByText(/You sign in to Claude once/);
  type("A spec");
  fireEvent.click(screen.getByRole("button", { name: "Ask Claude" }));
  fireEvent.click(await screen.findByText("Back"));
  await act(async () => {});
  act(() => signIn.emit({ type: "done", ok: true }));
  await screen.findByText("Claude is signed in on this Mac");
  expect(onAsk).not.toHaveBeenCalled();
});

it("the panel sends it once, the canvas shows the text, and the next steps follow", async () => {
  const { agent, start, say, finish } = agentPort(true);
  askForDocument("v1", "Plan a launch", "Ada's Claude");
  render(
    withPorts(
      { agent },
      <>
        <FirstDraft userName="Ada" isDesktop />
        <AgentChatDock vaultId="v1" agentName="Claude Code" />
      </>
    )
  );
  // The regular document view, saying who is on the page and what it is doing.
  expect((await screen.findByTestId("agents-here")).textContent).toContain("Ada's Claude · reading");
  await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
  expect(start.mock.calls[0][1].prompt).toMatch(/^\[First document\][\s\S]*Plan a launch$/);
  // Only their own words are in the conversation.
  expect(screen.getByText("Plan a launch")).toBeTruthy();
  say({ type: "tool_use", id: "w", name: "Write", input: { file_path: "/v/Launch plan.md", content: "# Launch plan\n\nOpen to 50" } });
  const written = await waitFor(() => {
    const page = document.querySelector<HTMLElement>("[data-testid=first-draft] .ProseMirror");
    expect(page?.textContent).toContain("Open to 50");
    return page!;
  });
  expect(written.querySelector("h1")?.textContent).toBe("Launch plan");
  expect(written.getAttribute("contenteditable")).toBe("false");
  say({ type: "tool_result", id: "w", content: "ok" });
  finish();
  expect(screen.queryByTestId("first-changes")).toBeNull();
  act(() => firstDocumentOpened("d1"));
  fireEvent.click(screen.getByText("Make it shorter"));
  await waitFor(() => expect(start).toHaveBeenCalledTimes(2));
  expect(start.mock.calls[1][1].prompt).toBe("Make it shorter");
  expect(screen.queryByTestId("other-agents")).toBeNull();
  finish();
  expect(screen.getByTestId("other-agents")).toBeTruthy();
  fireEvent.click(screen.getByText("Later"));
  expect(screen.queryByTestId("other-agents")).toBeNull();
});

it("waits for a new vault's folder, and gives the words back when it cannot be sent", async () => {
  let tries = 0;
  const { agent, start } = agentPort(true, vi.fn<Start>(async () => (++tries < 2 ? { ok: false, error: "vault-not-mounted" } : { ok: false, error: "claude-not-connected" })));
  askForDocument("v1", "Plan a launch", "Ada's Claude");
  render(withPorts({ agent }, <AgentChatDock vaultId="v1" agentName="Claude Code" />));
  await waitFor(() => expect(start).toHaveBeenCalledTimes(2), { timeout: 3000 });
  expect(await screen.findByRole("button", { name: "Sign in to Claude" })).toBeTruthy();
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Plan a launch");
});

it("brings the first change into view, once, and only when it is off the screen", async () => {
  const scrolled = vi.fn();
  const mark = (top: number) => {
    const el = document.createElement("p");
    el.className = "doc-change";
    el.getClientRects = () => [{}] as unknown as DOMRectList;
    el.getBoundingClientRect = () => ({ top, bottom: top + 20 }) as DOMRect;
    el.scrollIntoView = () => scrolled(top);
    return el;
  };
  const page = document.body.appendChild(document.createElement("div"));
  page.className = "ProseMirror";
  const frames = () => act(async () => void (await new Promise((done) => setTimeout(done, 60))));

  const first = render(<FirstChangeInView />);
  await frames();
  expect(scrolled).not.toHaveBeenCalled();
  page.append(mark(5000));
  await frames();
  page.prepend(mark(9000));
  await frames();
  expect(scrolled.mock.calls).toEqual([[5000]]);
  first.unmount();

  page.replaceChildren();
  scrolled.mockReset();
  render(<FirstChangeInView />);
  page.append(mark(100));
  await frames();
  expect(scrolled).not.toHaveBeenCalled();
  page.remove();
});

/** Markbase's own agent: the same port, with what the account has of it. */
const hostedOf = (agent: AgentPort, allowance: HostedAllowance): AgentPort => ({ ...agent, hosted: { current: () => allowance, onChange: () => () => {}, read: async () => {} } });

it("on the website it says what is free, and counts what was used when it offers an agent of their own", async () => {
  const { agent: local, start, say, finish } = agentPort(true);
  const agent = hostedOf(local, { used: 2, limit: 10, closed: null });
  const ask = render(withPorts({ agent }, <FirstAsk vaultId="v1" onAsk={() => {}} onEmptyPage={() => {}} />));
  expect(screen.getByText("8 free requests with Markbase")).toBeTruthy();
  expect(screen.queryByText(/on this Mac/)).toBeNull();
  // Its own name and logo, never the model's.
  expect(ask.container.textContent).not.toContain("Claude");
  expect(ask.container.querySelector("img")?.getAttribute("src")).toBe("/markbase-logo.png");
  ask.unmount();

  askForDocument("v1", "Plan a launch", "Markbase");
  render(withPorts({ agent }, <AgentChatDock vaultId="v1" agentName="Markbase" />));
  expect(screen.getByRole("textbox").getAttribute("placeholder")).toMatch(/Markbase( finishes)?$/);
  await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
  expect(start.mock.calls[0][1]).toMatchObject({ message: "Plan a launch" });
  say({ type: "session", sessionId: "c1" }, { type: "tool_use", id: "t", name: "Write", input: { file_path: "Launch plan.md", content: "# Plan" } }, { type: "tool_result", id: "t", content: "" });
  finish();
  act(() => firstDocumentOpened("d1"));
  fireEvent.click(await screen.findByText("Make it shorter"));
  await waitFor(() => expect(start).toHaveBeenCalledTimes(2));
  // The same conversation goes on.
  expect(start.mock.calls[1][1]).toMatchObject({ resume: "c1" });
  finish();
  expect(await screen.findByText(/^2 of 10 free requests used/)).toBeTruthy();
});

it("with no requests left, the first screen and the panel offer to connect an agent instead", async () => {
  const agent = hostedOf(agentPort(true).agent, { used: 10, limit: 10, closed: "used" });
  render(withPorts({ agent }, <><FirstAsk vaultId="v1" onAsk={() => {}} onEmptyPage={() => {}} /><AgentChatDock vaultId="v1" agentName="Markbase" /></>));
  expect(await screen.findAllByRole("button", { name: "Connect an agent" })).toHaveLength(2);
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.getByRole("button", { name: "Start with an empty page" })).toBeTruthy();
});

it("a first document that could not be written keeps what they asked, to try again", async () => {
  const { agent, start } = agentPort(true, vi.fn<Start>(async () => ({ ok: false, error: "It is down." })));
  const onEmptyPage = vi.fn();
  askForDocument("v1", "Plan a launch", "Ada's Claude");
  render(withPorts({ agent }, <><FirstFailed onEmptyPage={onEmptyPage} /><AgentChatDock vaultId="v1" agentName="Claude Code" /></>));
  await waitFor(() => expect(within(screen.getByTestId("first-failed")).getByText("It is down.")).toBeTruthy());
  const canvas = within(screen.getByTestId("first-failed"));
  expect(canvas.getByText("Plan a launch")).toBeTruthy();
  fireEvent.click(canvas.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(start).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(canvas.getByText("It is down.")).toBeTruthy());
  fireEvent.click(canvas.getByRole("button", { name: "Start with an empty page" }));
  expect(onEmptyPage).toHaveBeenCalled();
});
