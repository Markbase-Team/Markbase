// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

// The hook tells the editor which URLs are videos: a signed URL names the
// stored object by its hash, so only the registry knows it was `clip.mp4`.

const SIGNED = "https://s.example/sign/v/abc123?token=1";
const IMAGE = "https://s.example/sign/v/def?token=1";
vi.mock("../src/ui/doc-client", () => ({
  useDocFetch: () => async () =>
    new Response(
      JSON.stringify({
        assets: [
          // Written relative to the document; the target keeps the extension.
          { path: "notes/clip.mp4", url: SIGNED, targets: ["clip.mp4"] },
          { path: "assets/d.png", url: IMAGE, targets: ["assets/d.png"] },
        ],
      }),
      { status: 200 }
    ),
}));

const { useVaultMedia } = await import("../src/ui/use-vault-media");

describe("useVaultMedia isVideo", () => {
  it("knows a signed URL is a video by the target it stands for", async () => {
    const { result } = renderHook(() => useVaultMedia("v1", "d1"));
    await waitFor(() => expect(result.current.version).toBe(1));
    expect(result.current.isVideo(SIGNED.replace("token=1", "token=2"))).toBe(true);
    expect(result.current.isVideo(IMAGE)).toBe(false);
    // The lens still stores the target as written.
    expect(result.current.lens.toStorage(`![clip](${SIGNED})`)).toBe("![clip](clip.mp4)");
  });
});
