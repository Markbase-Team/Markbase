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

it("is connected with the webhook of a routine, and says why when it is refused", async () => {
  json.mockResolvedValueOnce({ connected: false });
  render(<GrokBotRow />);
  fireEvent.click(await screen.findByRole("button", { name: "Connect" }));
  fireEvent.click(screen.getByRole("button", { name: "Open Grok Bot" }));
  expect(openExternal).toHaveBeenCalledWith(grokBotSetupLink("https://markbase.test/mcp"));
  expect(screen.getByRole("button", { name: "Copy message" })).toBeTruthy();
  const form = screen.getByTestId("connect-grok-bot");
  const press = () => act(async () => void fireEvent.submit(form.querySelector("form")!));
  await press();
  expect(json).toHaveBeenCalledTimes(1);
  fireEvent.change(screen.getByLabelText("URL"), { target: { value: "https://api2.cursor.sh/automations/webhook/r1" } });
  fireEvent.change(screen.getByLabelText("Key"), { target: { value: "crsr_1" } });
  json.mockRejectedValueOnce(new Error("Grok Bot did not take the task: its webhook answered 401."));
  await press();
  expect(screen.getByRole("alert").textContent).toContain("401");
  json.mockResolvedValueOnce({ connected: true });
  await press();
  expect(json).toHaveBeenLastCalledWith("/api/v1/agent/grok-bot", { method: "PUT", body: JSON.stringify({ url: "https://api2.cursor.sh/automations/webhook/r1", key: "crsr_1" }) });
  json.mockResolvedValueOnce({ connected: false });
  fireEvent.click(await screen.findByRole("button", { name: "Disconnect" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Connect" })).toBeTruthy());
});

it("is not there when the server does not know", async () => {
  json.mockImplementationOnce(async () => {
    throw new Error("Not found.");
  });
  render(<GrokBotRow />);
  await act(async () => {});
  expect(screen.queryByRole("button")).toBeNull();
});
