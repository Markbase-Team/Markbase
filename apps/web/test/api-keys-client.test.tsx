// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The API keys page: a new key is shown once with the shared copy button, and
// the install command has one too.

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), message: vi.fn() }) }));
vi.mock("@markbase/ui/app-header", () => ({ AppHeader: () => null }));
const { ApiKeysClient } = await import("../src/app/dashboard/api-keys/api-keys-client");

const KEY = { id: "k1", name: "laptop", key_prefix: "mbk_ab", scopes: ["read", "write"], last_used_at: null, created_at: "2026-11-30T00:00:00Z", capability: null };
let writeText: ReturnType<typeof vi.fn>;
let gtag: ReturnType<typeof vi.fn>;
beforeEach(() => {
  gtag = vi.fn();
  vi.stubGlobal("gtag", gtag);
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) =>
      new Response(JSON.stringify(init?.method === "POST" ? { apiKey: KEY, token: "mbk_secret_1" } : { apiKeys: [] }), { status: 200 }),
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ApiKeysClient", () => {
  it("copies the install command, and a new key shown once", async () => {
    render(<ApiKeysClient instance="https://markbase.so" dream={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy command" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(String(writeText.mock.calls[0][0]).length).toBeGreaterThan(0);

    const name = screen.getByPlaceholderText(/./, { exact: false });
    fireEvent.change(name, { target: { value: "laptop" } });
    await act(async () => {
      fireEvent.submit(name.closest("form")!);
    });
    expect(await screen.findByText("mbk_secret_1")).not.toBeNull();
    // The server reports the key to Google Analytics; the page sends nothing.
    expect(gtag).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith("mbk_secret_1"));
    expect(screen.queryByTestId("dream-api-guide")).toBeNull();
  });

  it("shows how to run a dream, on this instance, where there is one", async () => {
    render(<ApiKeysClient instance="https://notes.example.com" dream />);
    fireEvent.click(screen.getByRole("button", { name: "Copy: Make a vault" }));
    await waitFor(() => expect(String(writeText.mock.lastCall?.[0])).toContain('MARKBASE="https://notes.example.com/api/v1"'));
  });
});
