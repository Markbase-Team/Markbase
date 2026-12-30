// @vitest-environment jsdom
import "./setup";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The share dialog lists a document's links, each with the one copy button
// every pasted value in the app shares, and a new link is copied as it is made,
// saying so only when it was.

const request = vi.fn<(path: string, init?: RequestInit) => Promise<{ ok: boolean; json: () => Promise<object> }>>();
vi.mock("@markbase/shared/api-client", () => ({ api: { request: (path: string, init?: RequestInit) => request(path, init) } }));
const success = vi.fn();
vi.mock("sonner", () => ({ toast: { success: (m: string) => success(m), error: vi.fn() } }));

vi.mock("../../src/ui/site-origin", () => ({ useSiteOrigin: () => "https://markbase.so" }));

const { ShareDialog } = await import("../../src/ui/share-dialog");

beforeEach(() => {
  success.mockReset();
  request.mockReset().mockResolvedValue({ ok: true, json: async () => ({ links: [{ id: "l1", token: "t", mode: "guest", capability: "commenter", url: "https://markbase.so/share/t" }] }) });
});

describe("ShareDialog", () => {
  it("lists the links and copies one", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<ShareDialog docId="d1" capability="editor" open onOpenChange={() => {}} />);
    expect(await screen.findByText("Can comment")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://markbase.so/share/t"));
  });

  it("copies a new link as it is made, and says it did only when it did", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const made = { ok: true, json: async () => ({ link: { id: "l2", url: "https://markbase.so/share/new" }, links: [] }) };
    render(<ShareDialog docId="d1" capability="editor" open onOpenChange={() => {}} />);
    await screen.findByText("Can comment");
    request.mockResolvedValueOnce(made);
    fireEvent.click(screen.getByRole("button", { name: /Create link/ }));
    await waitFor(() => expect(success).toHaveBeenCalledWith("Link created and copied"));
    expect(writeText).toHaveBeenCalledWith("https://markbase.so/share/new");
    writeText.mockRejectedValueOnce(new Error("denied"));
    request.mockResolvedValueOnce(made);
    fireEvent.click(screen.getByRole("button", { name: /Create link/ }));
    await waitFor(() => expect(success).toHaveBeenCalledWith("Link created"));
  });

  it.each(["viewer", "commenter"] as const)("gives a %s the document's address and no way to change who has it", async (capability) => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<ShareDialog docId="d1" capability={capability} open onOpenChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://markbase.so/dashboard/documents/d1"));
    expect(screen.queryByRole("button", { name: /Create link/ })).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });
});
