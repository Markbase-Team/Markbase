import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { DOMSerializer, type Node as PMNode } from "@tiptap/pm/model";
import type { NodeView } from "@tiptap/pm/view";
import { isVideoTarget } from "@markbase/shared/docs";

/**
 * Play `![clip](assets/clip.mp4)` as a video.
 *
 * It stays an image node: the markdown is the same image syntax (Obsidian embeds
 * it as video because of the extension), so a node of its own would need its own
 * parse and serialize rules on both client and server, only to write back the
 * exact text the image node already writes. Here only the drawing changes.
 *
 * The editor holds signed URLs, and a stored object is named by its hash, so the
 * URL has no extension to look at. `isVideo` asks the media registry, which knows
 * the path each URL stands for.
 */
export interface VideoEmbedOptions {
  isVideo: (src: string) => boolean;
}

const videoEmbedKey = new PluginKey("videoEmbed");

/** Events the player's own controls need; ProseMirror would take them for selection. */
const PLAYER_EVENTS = new Set(["mousedown", "mouseup", "click", "dblclick", "pointerdown", "pointerup"]);

/** The image node as a `<video>`; its `src` follows the node as the lens re-resolves it. */
export class VideoView implements NodeView {
  dom: HTMLVideoElement;

  constructor(
    private node: PMNode,
    private readonly isVideo: (node: PMNode) => boolean
  ) {
    this.dom = document.createElement("video");
    this.dom.className = "doc-video";
    this.dom.controls = true;
    this.dom.playsInline = true;
    // The first frame and the length, not the whole file, until someone presses play.
    this.dom.preload = "metadata";
    this.dom.contentEditable = "false";
    this.sync();
  }

  private sync(): void {
    const { src, alt, title } = this.node.attrs as { src: string; alt: string | null; title: string | null };
    if (this.dom.getAttribute("src") !== src) this.dom.setAttribute("src", src);
    // A video has no alt; its label is what a screen reader announces instead.
    if (alt) this.dom.setAttribute("aria-label", alt);
    else this.dom.removeAttribute("aria-label");
    if (title) this.dom.title = title;
    else this.dom.removeAttribute("title");
  }

  /** False when it stops being a video: ProseMirror then draws it afresh, as an image. */
  update(node: PMNode): boolean {
    if (node.type !== this.node.type || !this.isVideo(node)) return false;
    this.node = node;
    this.sync();
    return true;
  }

  stopEvent(event: Event): boolean {
    return PLAYER_EVENTS.has(event.type);
  }

  /** The player changes its own attributes as it plays; none of that is content. */
  ignoreMutation(): boolean {
    return true;
  }
}

/** The image node drawn as ProseMirror draws it by default. */
function imageView(node: PMNode): NodeView {
  const spec = node.type.spec.toDOM!(node);
  return { dom: DOMSerializer.renderSpec(document, spec).dom };
}

export const VideoEmbed = Extension.create<VideoEmbedOptions>({
  name: "videoEmbed",

  addOptions() {
    return { isVideo: isVideoTarget };
  },

  addProseMirrorPlugins() {
    const isVideo = (node: PMNode) => this.options.isVideo(node.attrs.src as string);
    return [
      new Plugin({
        key: videoEmbedKey,
        props: {
          nodeViews: {
            image: (node) => (isVideo(node) ? new VideoView(node, isVideo) : imageView(node)),
          },
        },
      }),
    ];
  },
});
