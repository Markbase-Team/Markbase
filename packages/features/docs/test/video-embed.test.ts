// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { docExtensions, docToMarkdown, markdownToDoc } from "@markbase/shared/docs";
import { VideoEmbed, VideoView } from "../src/ui/video-embed";

// `![clip](assets/clip.mp4)` is an image node that plays: the markdown stays the
// image syntax (Obsidian embeds it as video by the extension), and only the
// editor's drawing of it changes.

let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
});

function mount(md: string, isVideo?: (src: string) => boolean): Editor {
  editor = new Editor({
    element: document.createElement("div"),
    extensions: [...docExtensions, isVideo ? VideoEmbed.configure({ isVideo }) : VideoEmbed],
    content: markdownToDoc(md).toJSON(),
  });
  return editor;
}

const videos = (e: Editor) => [...e.view.dom.querySelectorAll("video")];
const images = (e: Editor) => [...e.view.dom.querySelectorAll("img:not(.ProseMirror-separator)")];

describe("VideoEmbed", () => {
  it("plays a video target and leaves an image an image", () => {
    const e = mount("![clip](assets/clip.mp4)\n\n![d](assets/d.png)\n");
    const [video] = videos(e);
    expect(video.getAttribute("src")).toBe("assets/clip.mp4");
    expect(video.controls).toBe(true);
    expect(video.playsInline).toBe(true);
    expect(video.preload).toBe("metadata");
    expect(video.getAttribute("aria-label")).toBe("clip");
    expect(video.className).toBe("doc-video");
    expect(images(e).map((i) => i.getAttribute("src"))).toEqual(["assets/d.png"]);
  });

  it("asks isVideo about the URL the editor holds", () => {
    // A signed URL names the object by its hash: no extension to go on.
    const url = "https://s.example/sign/v/abc?token=1";
    const e = mount(`![clip.mp4](${url})\n`, (src) => src === url);
    expect(videos(e).map((v) => v.getAttribute("src"))).toEqual([url]);
  });

  it("follows the node as its src is re-resolved", () => {
    const e = mount('![clip](assets/clip.mp4 "Demo")\n');
    const before = videos(e)[0];
    expect(before.title).toBe("Demo");
    const pos = 1; // the image, first thing in the first paragraph
    e.view.dispatch(e.state.tr.setNodeMarkup(pos, undefined, { src: "assets/other.webm", alt: "", title: null }));
    const after = videos(e)[0];
    expect(after).toBe(before); // patched, not rebuilt
    expect(after.getAttribute("src")).toBe("assets/other.webm");
    expect(after.hasAttribute("aria-label")).toBe(false);
    expect(after.hasAttribute("title")).toBe(false);
    // Same src again: left alone.
    e.view.dispatch(e.state.tr.setNodeMarkup(pos, undefined, { src: "assets/other.webm", alt: "x", title: null }));
    expect(videos(e)[0].getAttribute("aria-label")).toBe("x");
  });

  it("plays an Obsidian embed at its size, and drops the size it loses", () => {
    const e = mount("![[clip.mp4|640x360]]\n");
    const video = videos(e)[0];
    expect(video.getAttribute("width")).toBe("640");
    expect(video.getAttribute("height")).toBe("360");
    e.view.dispatch(e.state.tr.setNodeMarkup(1, undefined, { src: "clip.mp4", embed: "" }));
    expect(video.hasAttribute("width")).toBe(false);
    expect(video.hasAttribute("height")).toBe(false);
  });

  it("keeps an embed through HTML: copied from one editor, pasted in another", () => {
    const e = mount("![[d.png|300]]\n");
    const img = images(e)[0];
    expect(img.getAttribute("data-embed")).toBe("300");
    expect(img.getAttribute("width")).toBe("300");
    e.commands.setContent(e.getHTML());
    expect(docToMarkdown(e.state.doc)).toBe("![[d.png|300]]");
  });

  it("draws an image afresh when the target stops being a video", () => {
    const e = mount("![clip](assets/clip.mp4)\n");
    e.view.dispatch(e.state.tr.setNodeMarkup(1, undefined, { src: "assets/d.png", alt: "d" }));
    expect(videos(e)).toEqual([]);
    expect(images(e).map((i) => i.getAttribute("src"))).toEqual(["assets/d.png"]);
  });

  it("keeps the markdown the image syntax", () => {
    const e = mount("Watch: ![clip](assets/clip.mp4)\n");
    expect(videos(e)).toHaveLength(1);
    expect(e.getJSON().content?.[0].content?.[1]).toMatchObject({ type: "image", attrs: { src: "assets/clip.mp4" } });
  });

  it("lets the player's controls have their clicks, and ignores its own changes", () => {
    const node = markdownToDoc("![c](a.mp4)\n").firstChild!.firstChild!;
    const view = new VideoView(node, () => true);
    expect(view.stopEvent(new MouseEvent("mousedown"))).toBe(true);
    expect(view.stopEvent(new MouseEvent("click"))).toBe(true);
    expect(view.stopEvent(new Event("dragstart"))).toBe(false);
    expect(view.ignoreMutation()).toBe(true);
    // Another node type is never this view's to take.
    const para = markdownToDoc("text\n").firstChild!;
    expect(view.update(para)).toBe(false);
  });
});
