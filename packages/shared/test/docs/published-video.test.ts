import { describe, expect, it } from "vitest";
import { markdownToHtml } from "../../src/docs/html";
import { docAssetHref, docAssetTargetOf, isVideoSrc, linkDocImages, videoPlayerAttrs } from "../../src/docs/media";

// A published page draws `![clip](assets/clip.mp4)` as a player, the way the
// editor does. Its src is the document's asset link, which carries the target
// (and so the extension) in its `path`.

describe("docAssetTargetOf / isVideoSrc", () => {
  it("reads the target back out of a document's asset link", () => {
    expect(docAssetTargetOf(docAssetHref("d1", "assets/a b.mp4"))).toBe("assets/a b.mp4");
    expect(docAssetTargetOf("https://x.co/a.mp4")).toBeNull();
    expect(docAssetTargetOf("/api/v1/assets?doc=d1")).toBeNull();
  });

  it("judges the target in a link, and any other src as written", () => {
    expect(isVideoSrc(docAssetHref("d1", "clip.mov"))).toBe(true);
    expect(isVideoSrc(docAssetHref("d1", "assets/d.png"))).toBe(false);
    expect(isVideoSrc("https://x.co/demo.webm")).toBe(true);
    expect(isVideoSrc("https://x.co/d.png")).toBe(false);
  });
});

describe("markdownToHtml video", () => {
  it("renders a vault video as a player on its asset link", () => {
    const html = markdownToHtml(linkDocImages("Watch:\n\n![the demo](assets/clip.mp4)\n", "d1"));
    expect(html).toContain(
      '<video class="doc-video" src="/api/v1/assets?doc=d1&amp;path=assets%2Fclip.mp4" controls playsinline preload="metadata" aria-label="the demo"></video>'
    );
    expect(html).not.toContain("<img");
  });

  it("leaves out an empty label, and keeps an image an image", () => {
    const html = markdownToHtml("![](https://x.co/a.webm)\n\n![d](https://x.co/d.png)\n");
    expect(html).toContain('<video class="doc-video" src="https://x.co/a.webm" controls playsinline preload="metadata"></video>');
    expect(html).toContain('<img src="https://x.co/d.png" alt="d">');
  });
});

// One definition of the player, read by the editor (VideoView) and this page.
describe("videoPlayerAttrs", () => {
  it("is the same player everywhere: controls, inline, metadata only", () => {
    expect(videoPlayerAttrs({ src: "a.mp4" })).toEqual([
      ["class", "doc-video"],
      ["src", "a.mp4"],
      ["controls", true],
      ["playsinline", true],
      ["preload", "metadata"],
    ]);
  });

  it("labels the player with the alt text and titles it with the markdown title", () => {
    expect(videoPlayerAttrs({ src: "a.mp4", alt: "demo", title: "Demo" }).slice(5)).toEqual([
      ["aria-label", "demo"],
      ["title", "Demo"],
    ]);
  });

  it("gives a published video its title, escaped, as the editor does", () => {
    expect(markdownToHtml('![d](https://x.co/a.mp4 "A & B")\n')).toContain(' aria-label="d" title="A &amp; B"></video>');
  });
});
