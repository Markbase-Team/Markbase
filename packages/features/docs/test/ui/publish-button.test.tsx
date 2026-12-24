// @vitest-environment jsdom
import "./setup";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PublishControl, PublishStatus } from "../../src/ui/publish-button";

// Publishing a document for the first time copies its public link, and says
// it did only when it did. Once published, the dialog's link has the shared
// copy button beside it.

const PUBLISHED: PublishStatus = { published: true, url: "https://markbase.so/p/abc", version: 0 };
const request = vi.fn<(path: string, init?: RequestInit) => Promise<{ ok: boolean; json: () => Promise<PublishStatus> }>>();
vi.mock("@markbase/shared/api-client", () => ({ api: { request: (path: string, init?: RequestInit) => request(path, init) } }));
const success = vi.fn();
vi.mock("sonner", () => ({ toast: { success: (m: string) => success(m), error: vi.fn() } }));

const { PublishDialog, pickerLabel, publishLabel, usePublish } = await import("../../src/ui/publish-button");

let writeText: ReturnType<typeof vi.fn>;
beforeEach(() => {
  success.mockReset();
  request.mockReset().mockImplementation(async (_path, init) => ({ ok: true, json: async () => (init?.method === "POST" ? PUBLISHED : { published: false, url: null }) }));
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});

describe("publishLabel", () => {
  it("says the web, which Knowledge is not", () => {
    expect(publishLabel({ published: false, url: null })).toBe("Publish to web");
    expect(publishLabel({ ...PUBLISHED, behind: true })).toBe("Publish to web");
    expect(publishLabel(PUBLISHED)).toBe("Published to web");
  });
});

describe("pickerLabel", () => {
  it("names a published version older than the list by its number", () => {
    expect(pickerLabel(undefined, 3)).toBe("Version 4");
    expect(pickerLabel(undefined, null)).toBe("Choose a version");
    expect(pickerLabel(undefined, undefined)).toBe("Choose a version");
    expect(pickerLabel({ index: 2, at: Date.UTC(2026, 11, 20, 9, 5) }, 2)).toMatch(/Dec 20/);
  });
});

describe("usePublish", () => {
  it("copies the public link on a first publish and says so", async () => {
    const { result } = renderHook(() => usePublish("d1", { published: false, url: null }));
    await act(async () => result.current.publish());
    expect(writeText).toHaveBeenCalledWith(PUBLISHED.url);
    expect(success).toHaveBeenCalledWith("Published — public link copied");
  });

  it("says only Published when the clipboard refused", async () => {
    writeText.mockRejectedValue(new Error("denied"));
    const { result } = renderHook(() => usePublish("d1", { published: false, url: null }));
    await act(async () => result.current.publish());
    expect(success).toHaveBeenCalledWith("Published");
  });
});

describe("PublishDialog", () => {
  it("puts the copy button beside the public link", async () => {
    const control: PublishControl = { status: PUBLISHED, busy: false, publish: vi.fn(), unpublish: vi.fn(), refresh: vi.fn(async () => {}) };
    render(<PublishDialog open onOpenChange={() => {}} publish={control} />);
    screen.getByRole("button", { name: "Copy public link" }).click();
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(PUBLISHED.url));
  });
});
