import { describe, expect, it } from "vitest";
import { docAssetFor, docAssets } from "../src/server/doc-assets";
import type { AssetRow } from "../src/server/assets";

// Which vault files a document shows, and which image in its text names each:
// the one answer the editor, a published page and the daemon all get.

const row = (path: string): AssetRow => ({
  id: path, vault_id: "v1", path, sha256: `sha-${path}`, size_bytes: 1, content_type: "image/png", owner_id: "u1", created_at: "",
});
const VAULT = [row("assets/root.gif"), row("notes/assets/local.png"), row("notes/html.png"), row("private/secret.png")];

describe("docAssets", () => {
  it("resolves a target against the document's folder, then the vault root", () => {
    const md = "![a](assets/local.png)\n![b](assets/root.gif)\n![c](/assets/root.gif)";
    const out = docAssets("notes/post.md", md, VAULT);
    expect(out.map((a) => [a.row.path, a.targets])).toEqual([
      ["assets/root.gif", ["assets/root.gif", "/assets/root.gif"]],
      ["notes/assets/local.png", ["assets/local.png"]],
    ]);
  });

  it("lists a file named only by <img src>, with no targets, and skips code, the web and the unknown", () => {
    const md = [
      '<img src="html.png">',
      "`![x](private/secret.png)`",
      "![w](https://cdn.example/a.png)",
      "![m](assets/missing.png)",
      "![e](../../../escape.png)",
      "![d](assets/root.gif)",
      "![d](assets/root.gif)",
    ].join("\n");
    const out = docAssets("notes/post.md", md, VAULT);
    expect(out.map((a) => [a.row.path, a.targets])).toEqual([
      ["assets/root.gif", ["assets/root.gif"]],
      ["notes/html.png", []],
    ]);
  });

  it("resolves an Obsidian embed by name, keyed by the target as written", () => {
    const vault = [...VAULT, row("attachments/diagram.png"), row("attachments/clip.mp4")];
    const md = "![[diagram.png|300]]\n![[attachments/clip.mp4]]\n![[local.png]]\n![[gone.png]]\n![[Some note]]";
    const out = docAssets("notes/post.md", md, vault);
    expect(out.map((a) => [a.row.path, a.targets])).toEqual([
      ["notes/assets/local.png", ["local.png"]],
      ["attachments/diagram.png", ["diagram.png"]],
      ["attachments/clip.mp4", ["attachments/clip.mp4"]],
    ]);
    expect(docAssetFor(out, "diagram.png")?.path).toBe("attachments/diagram.png");
  });

  it("reads a document with no path from the vault root", () => {
    expect(docAssets(null, "![a](assets/root.gif)", VAULT).map((a) => a.row.path)).toEqual(["assets/root.gif"]);
  });
});

describe("docAssetFor", () => {
  const assets = docAssets("notes/post.md", "![a](assets/local.png)\n<img src=\"html.png\">", VAULT);

  it("finds a file by a target as written, or by its vault path", () => {
    expect(docAssetFor(assets, "assets/local.png")?.path).toBe("notes/assets/local.png");
    expect(docAssetFor(assets, "notes/html.png")?.path).toBe("notes/html.png");
  });

  it("finds nothing the document does not show", () => {
    expect(docAssetFor(assets, "private/secret.png")).toBeNull();
    expect(docAssetFor(assets, "html.png")).toBeNull();
  });
});
