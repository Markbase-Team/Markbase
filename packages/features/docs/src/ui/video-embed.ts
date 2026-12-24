import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { DOMSerializer, type Node as PMNode } from "@tiptap/pm/model";
import type { NodeView } from "@tiptap/pm/view";
import { isVideoTarget, videoPlayerAttrs } from "@markbase/shared/docs";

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
    this.dom.contentEditable = "false";
    this.sync();
  }

  /** The attributes `videoPlayerAttrs` gives this node, each set only when it changed (a new `src` reloads). */
  private sync(): void {
    const { src, alt, title, width, height } = this.node.attrs as {
      src: string;
      alt: string | null;
      title: string | null;
      width: number | null;
      height: number | null;
    };
    const want = new Map(videoPlayerAttrs({ src, alt, title, width, height }));
    for (const [name, value] of want) {
      const text = value === true ? "" : value;
      if (this.dom.getAttribute(name) !== text) this.dom.setAttribute(name, text);
    }
    // The optional ones, gone when the node no longer has them.
    for (const name of ["aria-label", "title", "width", "height"]) if (!want.has(name)) this.dom.removeAttribute(name);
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
