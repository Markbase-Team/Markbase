// @vitest-environment jsdom
import "./setup";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The share dialog lists a document's links, each with the one copy button
// every pasted value in the app shares.

const request = vi.fn<(path: string, init?: RequestInit) => Promise<{ ok: boolean; json: () => Promise<object> }>>();
vi.mock("@markbase/shared/api-client", () => ({ api: { request: (path: string, init?: RequestInit) => request(path, init) } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { ShareDialog } = await import("../../src/ui/share-dialog");

beforeEach(() => {
  request.mockReset().mockResolvedValue({ ok: true, json: async () => ({ links: [{ id: "l1", token: "t", mode: "guest", capability: "commenter", url: "https://markbase.so/share/t" }] }) });
});

describe("ShareDialog", () => {
  it("lists the links and copies one", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<ShareDialog docId="d1" open onOpenChange={() => {}} />);
    expect(await screen.findByText("Can comment")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://markbase.so/share/t"));
  });
});
