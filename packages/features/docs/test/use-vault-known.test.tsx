// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VaultKnown } from "../src/ui/use-vault-known";

// What the Properties panel is offered from the vault's connections: asked
// once per vault, nothing without a vault or when refused, and an answer for
// a vault no longer shown is dropped.

const json = vi.fn<(path: string, init?: RequestInit) => Promise<Partial<VaultKnown>>>();
vi.mock("@markbase/shared/api-client", () => ({ api: { json: (path: string, init?: RequestInit) => json(path, init) } }));

const { useVaultKnown, NOTHING_KNOWN } = await import("../src/ui/use-vault-known");

beforeEach(() => {
  json.mockReset().mockResolvedValue({ repository: "acme/api", paths: ["src/a.ts"], services: ["api"] });
});

describe("useVaultKnown", () => {
  it("asks the vault once and offers what it answered, with empty lists for what it left out", async () => {
    const { result, rerender } = renderHook(({ id }: { id: string | null }) => useVaultKnown(id), { initialProps: { id: "v1" as string | null } });
    expect(result.current).toEqual(NOTHING_KNOWN);
    await waitFor(() => expect(result.current.repository).toBe("acme/api"));
    expect(result.current).toEqual({ repository: "acme/api", paths: ["src/a.ts"], services: ["api"] });
    expect(json).toHaveBeenCalledWith("/api/v1/vaults/v1/known", { cache: "no-store" });
    json.mockResolvedValueOnce({});
    rerender({ id: "v2" });
    await waitFor(() => expect(json).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current).toEqual(NOTHING_KNOWN));
    rerender({ id: null });
    expect(result.current).toEqual(NOTHING_KNOWN);
    expect(json).toHaveBeenCalledTimes(2);
  });

  it("offers nothing when refused, and drops an answer for a vault no longer shown", async () => {
    json.mockRejectedValueOnce(new Error("HTTP 404"));
    const { result, rerender } = renderHook(({ id }: { id: string | null }) => useVaultKnown(id), { initialProps: { id: "v1" as string | null } });
    await waitFor(() => expect(json).toHaveBeenCalledTimes(1));
    expect(result.current).toEqual(NOTHING_KNOWN);
    let answer: (v: Partial<VaultKnown>) => void = () => {};
    json.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    rerender({ id: "v2" });
    rerender({ id: null });
    await act(async () => answer({ repository: "late/one", paths: [], services: [] }));
    expect(result.current).toEqual(NOTHING_KNOWN);
  });
});
