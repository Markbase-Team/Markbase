// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The hook behind the Connections cards, in the corners the cards never
// reach: no vault, not enabled, and an answer or a refusal that arrives
// after the dialog closed.

const json = vi.fn<(path: string, init?: RequestInit) => Promise<object>>();
vi.mock("@markbase/shared/api-client", () => ({ api: { json: (path: string, init?: RequestInit) => json(path, init) } }));

const { useVaultConnections } = await import("../src/ui/use-vault-connections");

beforeEach(() => {
  json.mockReset().mockResolvedValue({ webhooks: [] });
});

describe("useVaultConnections", () => {
  it("asks nothing without a vault or while not enabled, and connect does nothing without a vault", async () => {
    const { result, rerender } = renderHook(({ id, on }: { id: string | null; on: boolean }) => useVaultConnections(id, on), { initialProps: { id: null as string | null, on: true } });
    await act(async () => result.current.connect("github", "acme/api"));
    expect(json).not.toHaveBeenCalled();
    expect(result.current.busy).toBeNull();
    rerender({ id: "v1", on: false });
    expect(json).not.toHaveBeenCalled();
    expect(result.current.loading).toBe(false);
    rerender({ id: "v1", on: true });
    await waitFor(() => expect(json).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.loading).toBe(false));
  });

  it("drops a refusal that arrives after the dialog closed", async () => {
    let refuse: (e: Error) => void = () => {};
    json.mockImplementationOnce(() => new Promise((_, reject) => (refuse = reject)));
    const { result, unmount } = renderHook(() => useVaultConnections("v1", true));
    expect(result.current.loading).toBe(true);
    unmount();
    await act(async () => refuse(new Error("HTTP 500")));
    expect(result.current.error).toBeNull();
    expect(result.current.loading).toBe(true);
  });

  it("says when the list is refused, with a fallback for a refusal that says nothing", async () => {
    json.mockRejectedValueOnce(new Error(""));
    const { result } = renderHook(() => useVaultConnections("v1", true));
    await waitFor(() => expect(result.current.error).toBe("Couldn't read the vault's connections."));
    expect(result.current.loading).toBe(false);
  });
});
