// @vitest-environment jsdom
import "./ui/setup";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FlagView } from "@markbase/shared/docs";

// The sidebar's view of a vault's flags: asked once per vault, again when the
// vault's documents change or a flag does, and nothing when there is no vault
// to ask about. And whether the tree under them is folded.

const json = vi.fn();
vi.mock("@markbase/shared/api-client", () => ({ api: { json: (url: string, init?: RequestInit) => json(url, init) } }));

/** What is in local storage, held here: the test environment has none of its own. */
const stored = new Map<string, string>();
vi.mock("../src/ui/local-store", () => ({
  readLocal: (key: string) => stored.get(key) ?? null,
  writeLocal: (key: string, value: string) => void stored.set(key, value),
}));

const { flagsChanged, useVaultFlags } = await import("../src/ui/use-vault-flags");
const { useTreeFold } = await import("../src/ui/use-tree-fold");

const FLAG: FlagView = { id: "f1", vault_id: "v1", kind: "conflict", status: "open", how: "", found_at: "", evidence: [{ doc_id: "d1", title: "Pricing", role: "side", quote: "q" }] };
const settle = () => act(async () => {});

beforeEach(() => {
  json.mockReset();
  stored.clear();
});

describe("useVaultFlags", () => {
  it("asks for the vault's flags and gives the flagged documents and their marks", async () => {
    json.mockResolvedValue({ flags: [FLAG] });
    const { result } = renderHook(() => useVaultFlags("v 1"));
    expect(result.current.docs).toEqual([]);
    await settle();
    expect(json).toHaveBeenCalledWith("/api/v1/docs/flags?vault=v%201", { cache: "no-store" });
    expect(result.current.docs).toEqual([{ docId: "d1", title: "Pricing", kinds: ["conflict"] }]);
    expect(result.current.byDoc.get("d1")).toEqual(["conflict"]);
  });

  it("asks again when the vault's documents change, and when a flag does", async () => {
    json.mockResolvedValue({ flags: [FLAG] });
    const { rerender, unmount } = renderHook(({ key }) => useVaultFlags("v1", key), { initialProps: { key: 0 } });
    await settle();
    rerender({ key: 1 });
    await settle();
    expect(json).toHaveBeenCalledTimes(2);
    act(() => flagsChanged());
    await settle();
    expect(json).toHaveBeenCalledTimes(3);
    // Nobody is listening once it is gone.
    unmount();
    flagsChanged();
    expect(json).toHaveBeenCalledTimes(3);
  });

  it("asks nothing with no vault, or for what is shared with me", async () => {
    const { result, rerender } = renderHook(({ vault }: { vault: string | null }) => useVaultFlags(vault), { initialProps: { vault: null as string | null } });
    rerender({ vault: "shared" });
    await settle();
    expect(json).not.toHaveBeenCalled();
    expect(result.current.docs).toEqual([]);
  });

  it("shows no marks when the answer has none, is refused, or arrives after the vault changed", async () => {
    json.mockResolvedValueOnce({});
    const { result, rerender } = renderHook(({ vault }) => useVaultFlags(vault), { initialProps: { vault: "v1" } });
    await settle();
    expect(result.current.docs).toEqual([]);

    json.mockRejectedValueOnce(new Error("403"));
    rerender({ vault: "v2" });
    await settle();
    expect(result.current.docs).toEqual([]);

    // A slow answer for a vault no longer shown is dropped, whether it comes or fails.
    let answer: (v: { flags: FlagView[] }) => void = () => {};
    let refuse: (e: Error) => void = () => {};
    json.mockReturnValueOnce(new Promise((resolve) => (answer = resolve))).mockReturnValueOnce(new Promise((_, reject) => (refuse = reject))).mockResolvedValueOnce({ flags: [] });
    rerender({ vault: "v3" });
    rerender({ vault: "v4" });
    rerender({ vault: "v5" });
    await act(async () => {
      answer({ flags: [FLAG] });
      refuse(new Error("late"));
    });
    expect(result.current.docs).toEqual([]);
  });
});

describe("useTreeFold", () => {
  it("starts as told, then stays as the person left it, per vault", () => {
    const { result, rerender } = renderHook(({ vault, open }: { vault: string | null; open: boolean }) => useTreeFold(vault, open), { initialProps: { vault: "v1" as string | null, open: false } });
    expect(result.current[0]).toBe(false);
    act(() => result.current[1](true));
    expect(result.current[0]).toBe(true);
    expect(stored.get("markbase:docs:tree-open:v1")).toBe("1");

    // Another vault has its own answer; none yet, so the default.
    rerender({ vault: "v2", open: true });
    expect(result.current[0]).toBe(true);
    act(() => result.current[1](false));
    expect(stored.get("markbase:docs:tree-open:v2")).toBe("0");
    rerender({ vault: "v1", open: false });
    expect(result.current[0]).toBe(true);

    rerender({ vault: null, open: true });
    act(() => result.current[1](false));
    expect(stored.get("markbase:docs:tree-open:all")).toBe("0");
  });
});
