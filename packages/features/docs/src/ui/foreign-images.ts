import { Fragment, Slice, type Node } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import type { VaultMedia } from "./use-vault-media";

// Pasting images copied out of another document.
//
// The editor shows an image by a signed URL, so that is what the clipboard
// holds. The document it is pasted into does not know the URL, kept it as it
// was, and the image was gone when the URL expired within the hour. So the file
// is copied into this document's vault before the content goes in.

type Media = Pick<VaultMedia, "isForeign" | "copyIn">;

/** Each foreign image's `src`, with its description. */
function foreignIn(slice: Slice, media: Media): Map<string, string | null> {
  const found = new Map<string, string | null>();
  slice.content.descendants((node) => {
    if (node.type.name === "image" && media.isForeign(node.attrs.src)) found.set(node.attrs.src, node.attrs.alt);
  });
  return found;
}

export const hasForeign = (slice: Slice, media: Media): boolean => foreignIn(slice, media).size > 0;

/** The content with each image's `src` replaced; one whose file could not be copied (null) is left out. */
function withSources(content: Fragment, urls: Map<string, string | null>): Fragment {
  const out: Node[] = [];
  content.forEach((node) => {
    const url = node.type.name === "image" ? urls.get(node.attrs.src) : undefined;
    if (url === null) return;
    out.push(url ? node.type.create({ ...node.attrs, src: url }, null, node.marks) : node.copy(withSources(node.content, urls)));
  });
  return Fragment.fromArray(out);
}

/**
 * Paste `slice` once its foreign images are copied in, if the editor still shows
 * the document it was pasted into. False, doing nothing, when it has none.
 */
export function pasteWithForeign(view: EditorView, event: Event, slice: Slice, media: Media, stillHere: () => boolean): boolean {
  const foreign = foreignIn(slice, media);
  if (foreign.size === 0) return false;
  void (async () => {
    const urls = new Map<string, string | null>();
    // One at a time: the server picks each file a name no other has.
    for (const [src, name] of foreign) urls.set(src, await media.copyIn(src, name));
    if (view.isDestroyed || !stillHere()) return;
    const content = withSources(slice.content, urls);
    // A lone image that could not be copied leaves nothing to paste.
    if (content.size === 0) return;
    const ready = new Slice(content, slice.openStart, slice.openEnd);
    // Through the paste handlers again, for the ones that treat some places (a table) their own way.
    if (view.someProp("handlePaste", (f) => f(view, event as ClipboardEvent, ready))) return;
    view.dispatch(view.state.tr.replaceSelection(ready).scrollIntoView().setMeta("paste", true));
  })();
  return true;
}
