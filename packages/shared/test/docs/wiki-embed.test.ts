import { describe, expect, it } from "vitest";
import { docToMarkdown, markdownToDoc } from "../../src/docs/markdown";
import { docSchema } from "../../src/docs/schema";
import { excerpt, markdownToHtml } from "../../src/docs/html";
import {
  docAssetHref,
  embedSize,
  imageRefs,
  isEmbedTarget,
  isImageTarget,
  linkDocImages,
  MediaRegistry,
  rewriteImageRefs,
  videoPlayerAttrs,
  wikiEmbedAt,
  type ImageRef,
} from "../../src/docs/media";

// Obsidian's `![[diagram.png]]` and `![[diagram.png|300]]`. An Obsidian vault
// synced in place keeps writing them, so Markbase reads them as pictures and
// writes them back exactly: the file has to stay an Obsidian note.

describe("what an embed is", () => {
  it("is a picture or a video, by the extension", () => {
    expect(isImageTarget("a.PNG")).toBe(true);
    expect(isImageTarget("dir/a b.jpeg#x")).toBe(true);
    expect(isImageTarget("a.svg?v=2")).toBe(true);
    expect(isImageTarget("clip.mp4")).toBe(false);
    expect(isEmbedTarget("clip.webm")).toBe(true);
    expect(isEmbedTarget("Other note")).toBe(false);
    expect(isEmbedTarget("paper.pdf")).toBe(false);
    // What the editor's lens swaps a vault file for.
    expect(isEmbedTarget("https://s.example/sign/abc?token=1")).toBe(true);
  });

  it("reads the size and alt after the bar", () => {
    expect(embedSize("")).toEqual({ alt: null, width: null, height: null });
    expect(embedSize("300")).toEqual({ alt: null, width: 300, height: null });
    expect(embedSize("300x200")).toEqual({ alt: null, width: 300, height: 200 });
    expect(embedSize("a diagram")).toEqual({ alt: "a diagram", width: null, height: null });
    expect(embedSize("a|b|120")).toEqual({ alt: "a|b", width: 120, height: null });
  });

  it("is found at a position, or not", () => {
    expect(wikiEmbedAt("x ![[a b.png|300]] y", 2)).toEqual({ target: "a b.png", embed: "300", end: 18 });
    expect(wikiEmbedAt("![[ a.png ]]", 0)).toEqual({ target: "a.png", embed: "", end: 12 });
    expect(wikiEmbedAt("x ![[a.png]]", 0)).toBeNull();
    expect(wikiEmbedAt("![[Other note]]", 0)).toBeNull();
    expect(wikiEmbedAt("![[a.png", 0)).toBeNull();
  });
});

describe("imageRefs / rewriteImageRefs with embeds", () => {
  it("finds embeds beside markdown images, in order, outside code", () => {
    const md = "![[b.png|300]] and ![a](a.png) and `![[code.png]]` and ![[Note]] and ![[c.mp4]]";
    expect(imageRefs(md)).toEqual<ImageRef[]>([
      { alt: "", target: "b.png", start: 0, end: 14, embed: "300" },
      { alt: "a", target: "a.png", start: 19, end: 30, embed: null },
      { alt: "", target: "c.mp4", start: 69, end: 79, embed: "" },
    ]);
  });

  it("moves only the target, keeping the bar", () => {
    const md = "![[b.png|alt|300]] ![[c.png]] ![[keep.png]]";
    const out = rewriteImageRefs(md, (t) => (t === "keep.png" ? null : `x/${t}`));
    expect(out).toBe("![[x/b.png|alt|300]] ![[x/c.png]] ![[keep.png]]");
  });

  it("round-trips through the editor's lens", () => {
    const reg = new MediaRegistry([{ path: "b.png", url: "https://s.example/sign/1?token=a" }]);
    const md = "![[b.png|300]]\n";
    const shown = reg.lens().toEditor(md);
    expect(shown).toBe("![[https://s.example/sign/1?token=a|300]]\n");
    expect(reg.lens().toStorage(shown.replace("token=a", "token=b"))).toBe(md);
  });
});

describe("the editor's markdown", () => {
  it("parses an embed as an image node and writes it back exactly", () => {
    for (const md of [
      "![[attachments/diagram.png]]\n",
      "Text ![[d.png|300]] more\n",
      "![[d.png|a picture|300x200]]\n",
      "![[clip.mp4|400]]\n",
      "![a](plain.png)\n",
    ]) {
      expect(docToMarkdown(markdownToDoc(md)) + "\n").toBe(md);
    }
    const img = markdownToDoc("![[d.png|a picture|300x200]]").firstChild!.firstChild!;
    expect(img.type.name).toBe("image");
    expect(img.attrs).toMatchObject({ src: "d.png", alt: "a picture", width: 300, height: 200, embed: "a picture|300x200" });
    const bare = markdownToDoc("![[d.png]]").firstChild!.firstChild!;
    expect(bare.attrs).toMatchObject({ src: "d.png", alt: null, width: null, height: null, embed: "" });
    expect(markdownToDoc("![a](p.png)").firstChild!.firstChild!.attrs.embed).toBeNull();
  });

  it("writes an embed with no file yet as an empty one", () => {
    const image = docSchema.nodes.image.create({ embed: "" });
    expect(docToMarkdown(docSchema.node("doc", null, [docSchema.node("paragraph", null, [image])]))).toBe("![[]]");
  });

  it("leaves a note embed, and a script, as the text they are", () => {
    for (const md of ["![[Other note]]", "![[javascript:alert(1).png]]"]) {
      const para = markdownToDoc(md).firstChild!;
      expect(para.textContent).toBe(md);
      expect(docToMarkdown(markdownToDoc(md))).toBe(md);
    }
  });
});

describe("the published page", () => {
  it("draws an embed as a picture at its size", () => {
    const html = markdownToHtml(linkDocImages("![[d.png|a <b>|300x200]] ![[e.png]]", "doc1"));
    const href = docAssetHref("doc1", "d.png").replace(/&/g, "&amp;");
    expect(html).toContain(`<img src="${href}" alt="a &lt;b&gt;" width="300" height="200">`);
    expect(html).toContain(`<img src="${docAssetHref("doc1", "e.png").replace(/&/g, "&amp;")}" alt="">`);
  });

  it("draws a video embed as the player the editor draws", () => {
    const html = markdownToHtml(linkDocImages("![[clip.mp4|640x360]]", "doc1"));
    expect(html).toContain('<video class="doc-video"');
    expect(html).toContain('width="640" height="360"></video>');
    expect(html).not.toContain("<img");
  });

  it("leaves embeds out of an excerpt", () => {
    expect(excerpt("Hello ![[d.png|300]] world")).toBe("Hello world");
  });
});

describe("videoPlayerAttrs", () => {
  it("carries an embed's size", () => {
    expect(videoPlayerAttrs({ src: "c.mp4", width: 400, height: 300 })).toContainEqual(["width", "400"]);
    expect(videoPlayerAttrs({ src: "c.mp4", width: 400, height: 300 })).toContainEqual(["height", "300"]);
    expect(videoPlayerAttrs({ src: "c.mp4" }).map(([n]) => n)).not.toContain("width");
  });
});
