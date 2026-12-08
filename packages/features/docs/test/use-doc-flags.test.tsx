// @vitest-environment jsdom
import "./ui/setup";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FlagView } from "@markbase/shared/docs";

// The hook that asks what Markbase flagged on a document, and removes a flag:
// what is asked, what is shown, and what is said when it does not work.

vi.mock("../src/ui/use-live-doc", () => ({ useLiveDoc: () => ({ tick: 0, local: false, ydoc: null, join: "joined" }) }));
const fetchMock = vi.fn();
vi.mock("../src/ui/doc-client", () => ({ useDocFetch: () => fetchMock }));

const changed = vi.fn();
vi.mock("../src/ui/use-vault-flags", () => ({ flagsChanged: () => changed() }));

const { useDocFlags } = await import("../src/ui/use-doc-flags");

const FLAG: FlagView = { id: "f1", vault_id: "v1", kind: "conflict", status: "open", how: "Two documents disagree.", found_at: "2026-12-07T10:00:00Z", evidence: [] };
const answer = (body: { flags?: FlagView[]; error?: string; dismissed?: boolean }, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body });
const settle = () => act(async () => {});

beforeEach(() => {
  fetchMock.mockReset();
  changed.mockReset();
});

describe("useDocFlags", () => {
  it("asks for the document's flags, and has none until answered", async () => {
    fetchMock.mockResolvedValue(answer({ flags: [FLAG] }));
    const { result } = renderHook(() => useDocFlags("d1"));
    expect(result.current).toMatchObject({ flags: null, loading: true, available: true });
    await settle();
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/docs/d1/flags", { cache: "no-store" });
    expect(result.current).toMatchObject({ flags: [FLAG], loading: false, dismissing: null, error: null });
  });

  it("removes a flag and asks again", async () => {
    fetchMock.mockResolvedValueOnce(answer({ flags: [FLAG] })).mockResolvedValueOnce(answer({ dismissed: true })).mockResolvedValueOnce(answer({ flags: [] }));
    const { result } = renderHook(() => useDocFlags("d1"));
    await settle();
    await act(() => result.current.dismiss("f1"));
    expect(fetchMock.mock.calls[1]).toEqual(["/api/v1/docs/d1/flags/dismiss", { method: "POST", headers: { "content-type": "application/json" }, body: '{"flag":"f1"}' }]);
    expect(result.current).toMatchObject({ flags: [], dismissing: null, error: null });
    // The sidebar's list is asked for again too.
    expect(changed).toHaveBeenCalledTimes(1);
    await act(() => result.current.refresh());
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("says why a flag could not be removed, in the server's words when it has some", async () => {
    fetchMock.mockResolvedValueOnce(answer({ flags: [FLAG] })).mockResolvedValueOnce(answer({ error: "This document has no such open flag." }, false));
    const { result } = renderHook(() => useDocFlags("d1"));
    await settle();
    await act(() => result.current.dismiss("f1"));
    expect(result.current).toMatchObject({ error: "This document has no such open flag.", flags: [FLAG], dismissing: null });
    expect(changed).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => Promise.reject(new Error("not json")) });
    await act(() => result.current.dismiss("f1"));
    expect(result.current.error).toBe("Couldn't remove the flag.");

    fetchMock.mockRejectedValueOnce(new Error("offline"));
    await act(() => result.current.dismiss("f1"));
    expect(result.current.error).toBe("Couldn't reach Markbase to remove the flag.");
  });
});
