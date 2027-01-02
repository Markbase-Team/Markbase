// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { grokBotSetupLink } from "@markbase/shared/grok-bot";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

// Connecting Grok Bot, from the list of tasks.

const json = vi.fn();
vi.mock("@markbase/shared/api-client", () => ({ api: { json: (...args: unknown[]) => json(...args) } }));
vi.mock("../../src/ui/site-origin", () => ({ useSiteOrigin: () => "https://markbase.test" }));
const openExternal = vi.fn();
vi.mock("../../src/ui/ports", () => ({ useDocsPorts: () => ({ links: { openExternal } }) }));
vi.mock("@markbase/shared/host", async (original) => ({ ...(await original<typeof import("@markbase/shared/host")>()), isDesktopApp: () => true }));
const { GrokBotRow } = await import("../../src/ui/grok-bot");

beforeAll(() => vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }));
beforeEach(() => json.mockReset());
afterEach(cleanup);

const NOT_YET = { signedIn: null, reach: "none" };

it("is connected with the webhook of a routine, and says why when it is refused", async () => {
  json.mockResolvedValue(NOT_YET);
  render(<GrokBotRow />);
  fireEvent.click(await screen.findByRole("button", { name: "Connect" }));
  fireEvent.click(screen.getByRole("button", { name: "Open Grok Bot" }));
  expect(openExternal).toHaveBeenCalledWith(grokBotSetupLink("https://markbase.test/mcp"));
  expect(screen.getByRole("button", { name: "Copy message" })).toBeTruthy();
  const press = () => act(async () => void fireEvent.submit(screen.getByTestId("connect-grok-bot").querySelector("form")!));
  await press();
  expect(json).not.toHaveBeenCalledWith("/api/v1/agent/grok-bot", expect.objectContaining({ method: "PUT" }));
  fireEvent.change(screen.getByLabelText("URL"), { target: { value: "https://api2.cursor.sh/automations/webhook/r1" } });
  fireEvent.change(screen.getByLabelText("Key"), { target: { value: "crsr_1" } });
  json.mockRejectedValueOnce(new Error("Grok Bot did not take the task: its webhook answered 401."));
  await press();
  expect(screen.getByRole("alert").textContent).toContain("401");
  json.mockResolvedValueOnce({ ...NOT_YET, reach: "sent" });
  await press();
  expect(json).toHaveBeenLastCalledWith("/api/v1/agent/grok-bot", { method: "PUT", body: JSON.stringify({ url: "https://api2.cursor.sh/automations/webhook/r1", key: "crsr_1" }) });
  // The webhook took a task. That is not an answer.
  expect(screen.getByLabelText("Grok Bot says hello: waiting")).toBeTruthy();
  expect(screen.queryByText(/^Connected/)).toBeNull();
});

it("ticks each step as it is seen to happen, and says Connected only after the answer", async () => {
  vi.useFakeTimers();
  try {
    const next = async (status: object) => {
      json.mockResolvedValue(status);
      await act(async () => void (await vi.advanceTimersByTimeAsync(3_000)));
    };
    json.mockResolvedValue(NOT_YET);
    render(<GrokBotRow />);
    await next(NOT_YET);
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(screen.getByLabelText("Send Grok Bot one message: to do")).toBeTruthy();
    const signedIn = new Date().toISOString();
    await next({ signedIn, reach: "none" });
    expect(screen.getByLabelText("Send Grok Bot one message: done")).toBeTruthy();
    expect(screen.getByLabelText("Paste its webhook: to do")).toBeTruthy();
    await next({ signedIn, reach: "opened" });
    expect(screen.getByLabelText("Paste its webhook: done")).toBeTruthy();
    expect(screen.queryByText(/^Connected/)).toBeNull();
    await next({ signedIn, reach: "answered" });
    expect(screen.getByLabelText("Grok Bot says hello: done")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByText(/^Connected/)).toBeTruthy();
    const asked = json.mock.calls.length;
    await next({ signedIn, reach: "answered" });
    expect(json).toHaveBeenCalledTimes(asked);
    json.mockResolvedValue({ signedIn, reach: "none" });
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Disconnect" })));
    expect(screen.getByText("Signed in. Its webhook is missing.")).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

it("is not there when the server does not know", async () => {
  json.mockImplementationOnce(async () => {
    throw new Error("Not found.");
  });
  render(<GrokBotRow />);
  await act(async () => {});
  expect(screen.queryByRole("button")).toBeNull();
});
