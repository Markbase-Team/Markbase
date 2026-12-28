// @vitest-environment jsdom
import type { ReactElement } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Where the editor gets the URLs for a document's images: one request to the one
// route for a document's images, the same for its owner, a member and a guest
// (whose share token `useDocFetch` carries), and a pasted file registered before
// it is shown.

type Assets = { assets?: Array<{ path: string; url: string | null; targets?: string[] }> };
const docFetch = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>();
vi.mock("../src/ui/doc-client", () => ({ useDocFetch: () => docFetch }));
const request = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>();
vi.mock("@markbase/shared/api-client", () => ({
  api: { request: (path: string, init?: RequestInit) => request(path, init) },
}));

const toastError = vi.fn();
vi.mock("sonner", () => ({ toast: { error: (message: string | ReactElement<{ children: string }>) => toastError(typeof message === "string" ? message : message.props.children) } }));

const { DIRECT_UPLOAD_BYTES, MAX_ASSET_BYTES } = await import("@markbase/shared/docs");
const { useVaultMedia } = await import("../src/ui/use-vault-media");

const IMG = "![shot](assets/01.gif)";
const DOC_URL = "/api/v1/assets?doc=d1";
const ok = (body: Assets) => new Response(JSON.stringify(body), { status: 200 });

beforeEach(() => {
  docFetch.mockReset();
  request.mockReset();
  toastError.mockReset();
});

describe("useVaultMedia", () => {
  it("asks the document's route and resolves each target as the text writes it", async () => {
    docFetch.mockResolvedValue(
      ok({
        assets: [
          { path: "notes/assets/01.gif", url: "https://s/01.gif?t=1", targets: ["assets/01.gif"] },
          { path: "notes/gone.png", url: null, targets: ["gone.png"] },
        ],
      })
    );
    const { result } = renderHook(() => useVaultMedia("v1", "d1"));
    await waitFor(() => expect(result.current.version).toBe(1));
    expect(docFetch).toHaveBeenCalledWith(DOC_URL, { cache: "no-store" });
    expect(result.current.ready).toBe(true);
    expect(result.current.lens.toEditor(IMG)).toBe("![shot](https://s/01.gif?t=1)");
    expect(result.current.lens.toStorage("![shot](https://s/01.gif?t=9)")).toBe(IMG);
  });

  it("asks the same for a guest, who has no vault id", async () => {
    docFetch.mockResolvedValue(ok({ assets: [{ path: "assets/01.gif", url: "https://s/01.gif" }] }));
    const { result } = renderHook(() => useVaultMedia(null, "d1"));
    await waitFor(() => expect(result.current.version).toBe(1));
    // An answer without targets: the vault path is the name.
    expect(result.current.lens.toEditor(IMG)).toBe("![shot](https://s/01.gif)");
  });

  it("asks nothing for a local file", async () => {
    const { result } = renderHook(() => useVaultMedia(null, "local:/notes/a.md"));
    await act(async () => {});
    expect(docFetch).not.toHaveBeenCalled();
    expect(result.current.ready).toBe(false);
  });

  it("leaves paths as they are when refused or offline", async () => {
    docFetch.mockResolvedValueOnce(new Response("{}", { status: 404 })).mockRejectedValueOnce(new Error("offline"));
    const { result, rerender } = renderHook(({ d }: { d: string }) => useVaultMedia("v1", d), { initialProps: { d: "d1" } });
    await waitFor(() => expect(result.current.ready).toBe(true));
    rerender({ d: "d2" });
    await waitFor(() => expect(docFetch).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.version).toBe(0);
    expect(result.current.lens.toEditor(IMG)).toBe(IMG);
  });

  it("drops an answer that arrives after the document changed, and starts the next one clean", async () => {
    let answer: (r: Response) => void = () => {};
    docFetch.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    docFetch.mockResolvedValue(ok({}));
    const { result, rerender } = renderHook(({ d }: { d: string }) => useVaultMedia("v1", d), { initialProps: { d: "d1" } });
    rerender({ d: "d2" });
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => answer(ok({ assets: [{ path: "assets/01.gif", url: "https://s/late" }] })));
    expect(result.current.version).toBe(0);
    expect(result.current.lens.toEditor(IMG)).toBe(IMG);
  });

  it("uploads a pasted file and registers it before the editor sees its URL", async () => {
    docFetch.mockResolvedValue(ok({}));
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
    expect(result.current.lens.toStorage("![a](https://s/new.gif)")).toBe("![a](assets/new.gif)");
  });

  it("returns no URL for a refused upload, an answer without one, or no vault", async () => {
    docFetch.mockResolvedValue(ok({}));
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

  it("tells the person when a file is too big, refused, or never got through", async () => {
    docFetch.mockResolvedValue(ok({}));
    const { result } = renderHook(() => useVaultMedia("v1", "d1"));
    await waitFor(() => expect(result.current.ready).toBe(true));
    const small = new File(["x"], "x.gif", { type: "image/gif" });

    const huge = new File([new Uint8Array(MAX_ASSET_BYTES + 1)], "clip.mp4", { type: "video/mp4" });
    await expect(result.current.upload(huge)).resolves.toBeNull();
    expect(toastError).toHaveBeenLastCalledWith("clip.mp4 is 26 MB. The limit is 25 MB.");
    expect(request).not.toHaveBeenCalled();

    request.mockResolvedValueOnce(new Response("{}", { status: 413 }));
    await expect(result.current.upload(small)).resolves.toBeNull();
    expect(toastError).toHaveBeenLastCalledWith("Couldn't upload x.gif. Try again.");

    request.mockRejectedValueOnce(new Error("offline"));
    await expect(result.current.upload(small)).resolves.toBeNull();
    expect(toastError).toHaveBeenLastCalledWith("Couldn't upload x.gif. Check your connection and try again.");
  });

  it("sends a large file straight to storage", async () => {
    docFetch.mockResolvedValue(ok({}));
    const storage = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}"));
    request
      .mockResolvedValueOnce(new Response(JSON.stringify({ upload_id: "u", url: "https://storage/put" }), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ asset: { path: "assets/clip.mp4", url: "https://s/clip" } }), { status: 201 }));
    const { result } = renderHook(() => useVaultMedia("v1", "d1"));
    await waitFor(() => expect(result.current.ready).toBe(true));
    const big = new File([new Uint8Array(DIRECT_UPLOAD_BYTES + 1)], "clip.mp4", { type: "video/mp4" });
    let url: string | null = null;
    await act(async () => {
      url = await result.current.upload(big);
    });
    expect(url).toBe("https://s/clip");
    expect(storage.mock.calls[0][0]).toBe("https://storage/put");
    storage.mockRestore();
  });
});
