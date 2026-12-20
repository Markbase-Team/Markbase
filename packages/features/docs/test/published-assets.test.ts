import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PublishedTab } from "../src/server/publish";

// Images on a published page. The markdown names a vault path, which the public
// page cannot load, so each image points at /p/<slug>/asset, which signs a URL
// on demand. That route serves only a file the published text references: the
// slug is public, the rest of the vault is not.

const tabs: PublishedTab[] = [];
let published = true;
vi.mock("../src/server/publish", () => ({
  getPublishedTabs: async () => (published ? { publishedAt: null, updatedAt: "", ownerId: "u1", tabs } : null),
}));
const getAssetByPath = vi.fn<(vaultId: string, path: string) => Promise<{ vault_id: string; sha256: string } | null>>();
const signAssetUrl = vi.fn<(vaultId: string, sha256: string) => Promise<string | null>>();
vi.mock("../src/server/assets", () => ({
  getAssetByPath: (v: string, p: string) => getAssetByPath(v, p),
  signAssetUrl: (v: string, s: string) => signAssetUrl(v, s),
}));

const { publicImageMarkdown, publishedAssetHref, publishedAssetUrl } = await import("../src/server/published-assets");

function tab(over: Partial<PublishedTab>): PublishedTab {
  return { id: "d1", title: "Post", content: "", path: "post.md", vaultId: "v1", ...over };
}

beforeEach(() => {
  tabs.length = 0;
  published = true;
  getAssetByPath.mockReset().mockImplementation(async (v) => ({ vault_id: v, sha256: "abc" }));
  signAssetUrl.mockReset().mockResolvedValue("https://store/abc?token=t");
});

describe("publicImageMarkdown", () => {
  it("points vault images at the public route and leaves the rest alone", () => {
    const md = [
      "![a](assets/01.gif)",
      "![b](../../escape.png)",
      "![c](https://cdn.example/x.png)",
      "`![d](assets/code.png)`",
    ].join("\n");
    const out = publicImageMarkdown("my post", tab({ content: md, path: "notes/post.md" }));
    expect(out).toContain(`![a](${publishedAssetHref("my post", "notes/assets/01.gif")})`);
    expect(out).toContain("/p/my%20post/asset?path=notes%2Fassets%2F01.gif");
    expect(out).toContain("![c](https://cdn.example/x.png)");
    expect(out).toContain("`![d](assets/code.png)`");
    // Climbs out of the vault, so there is no file to point at.
    expect(out).toContain("![b](../../escape.png)");
  });

  it("resolves against the vault root for a tab with no path", () => {
    expect(publicImageMarkdown("s", tab({ content: "![a](assets/a.png)", path: null }))).toBe(
      "![a](/p/s/asset?path=assets%2Fa.png)"
    );
  });
});

describe("publishedAssetUrl", () => {
  it("signs a file the published text references", async () => {
    tabs.push(tab({ content: "intro" }), tab({ id: "d2", content: "![a](assets/01.gif)", vaultId: "v2" }));
    await expect(publishedAssetUrl("s", "assets/01.gif")).resolves.toBe("https://store/abc?token=t");
    expect(getAssetByPath).toHaveBeenCalledWith("v2", "assets/01.gif");
    expect(signAssetUrl).toHaveBeenCalledWith("v2", "abc");
  });

  it("resolves a tab with no path against the vault root", async () => {
    tabs.push(tab({ content: "![a](assets/01.gif)", path: null }));
    await expect(publishedAssetUrl("s", "assets/01.gif")).resolves.toBe("https://store/abc?token=t");
  });

  it("refuses a file the text does not reference, even one in the same vault", async () => {
    tabs.push(tab({ content: "![a](assets/01.gif)" }));
    await expect(publishedAssetUrl("s", "assets/private.png")).resolves.toBeNull();
    expect(getAssetByPath).not.toHaveBeenCalled();
  });

  it("is null when the slug is not published, the tab has no vault, or the file is gone", async () => {
    published = false;
    await expect(publishedAssetUrl("s", "assets/01.gif")).resolves.toBeNull();
    published = true;
    tabs.push(tab({ content: "![a](assets/01.gif)", vaultId: null, path: null }));
    await expect(publishedAssetUrl("s", "assets/01.gif")).resolves.toBeNull();
    tabs.length = 0;
    tabs.push(tab({ content: "![a](assets/01.gif)" }));
    getAssetByPath.mockResolvedValueOnce(null);
    await expect(publishedAssetUrl("s", "assets/01.gif")).resolves.toBeNull();
    expect(signAssetUrl).not.toHaveBeenCalled();
  });
});
