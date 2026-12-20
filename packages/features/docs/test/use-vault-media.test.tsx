// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Where the editor gets the URLs for a document's images: the vault list for
// its owner, the document's own list for a member it was shared with (who is
// refused the vault list), and a pasted file registered before it is shown.

type Assets = { assets?: Array<{ path: string; url: string | null }> };
const cachedGet = vi.fn<(url: string) => Promise<Assets>>();
const invalidateCache = vi.fn<(prefix?: string) => void>();
vi.mock("@markbase/ui/app-cache", () => ({
  cachedGet: (url: string) => cachedGet(url),
  invalidateCache: (prefix?: string) => invalidateCache(prefix),
}));
const request = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>();
vi.mock("@markbase/shared/api-client", () => ({
  api: { request: (path: string, init?: RequestInit) => request(path, init) },
}));

const { useVaultMedia } = await import("../src/ui/use-vault-media");

const IMG = "![shot](assets/01.gif)";
const VAULT_URL = "/api/v1/assets?vault=v1";
const DOC_URL = "/api/v1/assets?doc=d1";

beforeEach(() => {
  cachedGet.mockReset();
  invalidateCache.mockReset();
  request.mockReset();
});

describe("useVaultMedia", () => {
  it("resolves the owner's images from the vault list", async () => {
    cachedGet.mockResolvedValue({ assets: [{ path: "assets/01.gif", url: "https://s/01.gif?t=1" }] });
    const { result } = renderHook(() => useVaultMedia("v1", "d1"));
    await waitFor(() => expect(result.current.version).toBe(1));
    expect(cachedGet).toHaveBeenCalledTimes(1);
    expect(cachedGet).toHaveBeenCalledWith(VAULT_URL);
    expect(result.current.ready).toBe(true);
    expect(result.current.lens.toEditor(IMG)).toBe("![shot](https://s/01.gif?t=1)");
  });

  it("falls back to the document's list for a member refused the vault list", async () => {
    cachedGet.mockImplementation(async (url) => {
      if (url === VAULT_URL) throw new Error(`404 Not Found for ${url}`);
      return { assets: [{ path: "assets/01.gif", url: "https://s/01.gif?t=2" }, { path: "assets/gone.png", url: null }] };
    });
    const { result } = renderHook(() => useVaultMedia("v1", "d1"));
    await waitFor(() => expect(result.current.version).toBe(1));
    expect(cachedGet.mock.calls.map(([u]) => u)).toEqual([VAULT_URL, DOC_URL]);
    expect(result.current.lens.toEditor(IMG)).toBe("![shot](https://s/01.gif?t=2)");
  });

  it("leaves paths as they are when neither list can be had", async () => {
    cachedGet.mockRejectedValue(new Error("offline"));
    const { result } = renderHook(() => useVaultMedia("v1", "d1"));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(cachedGet).toHaveBeenCalledTimes(2);
    expect(result.current.version).toBe(0);
    expect(result.current.lens.toEditor(IMG)).toBe(IMG);
  });

  it("has no fallback without a document, and asks nothing without a vault", async () => {
    cachedGet.mockRejectedValue(new Error("404"));
    const { result, rerender } = renderHook(({ v }: { v: string | null }) => useVaultMedia(v), {
      initialProps: { v: "v1" as string | null },
    });
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(cachedGet).toHaveBeenCalledTimes(1);
    rerender({ v: null });
    expect(cachedGet).toHaveBeenCalledTimes(1);
  });

  it("drops a list that arrives after the document moved on", async () => {
    let answer: (v: Assets) => void = () => {};
    cachedGet.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    cachedGet.mockResolvedValue({});
    const { result, rerender } = renderHook(({ v }: { v: string }) => useVaultMedia(v, "d1"), {
      initialProps: { v: "v1" },
    });
    rerender({ v: "v2" });
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => answer({ assets: [{ path: "assets/01.gif", url: "https://s/late" }] }));
    expect(result.current.version).toBe(0);
    expect(result.current.lens.toEditor(IMG)).toBe(IMG);
  });

  it("uploads a pasted file and registers it before the editor sees its URL", async () => {
    cachedGet.mockResolvedValue({});
    request.mockResolvedValueOnce(
      new Response(JSON.stringify({ asset: { path: "assets/new.gif", url: "https://s/new.gif" } }), { status: 201 })
    );
    const { result } = renderHook(() => useVaultMedia("v1", "d1"));
    await waitFor(() => expect(result.current.ready).toBe(true));
    let url: string | null = null;
    await act(async () => {
      url = await result.current.upload(new File(["x"], "new.gif", { type: "image/gif" }));
    });
    expect(url).toBe("https://s/new.gif");
    expect(request.mock.calls[0][0]).toBe("/api/v1/assets");
    expect(invalidateCache).toHaveBeenCalledWith("/api/v1/assets");
    expect(result.current.lens.toStorage("![a](https://s/new.gif)")).toBe("![a](assets/new.gif)");
  });

  it("returns no URL for a refused upload, an answer without one, or no vault", async () => {
    cachedGet.mockResolvedValue({});
    request
      .mockResolvedValueOnce(new Response("{}", { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ asset: { path: "assets/x.gif", url: null } }), { status: 201 }));
    const file = new File(["x"], "x.gif", { type: "image/gif" });
    const { result, rerender } = renderHook(({ v }: { v: string | null }) => useVaultMedia(v, "d1"), {
      initialProps: { v: "v1" as string | null },
    });
    await waitFor(() => expect(result.current.ready).toBe(true));
    await expect(result.current.upload(file)).resolves.toBeNull();
    await expect(result.current.upload(file)).resolves.toBeNull();
    rerender({ v: null });
    await expect(result.current.upload(file)).resolves.toBeNull();
    expect(request).toHaveBeenCalledTimes(2);
  });
});
