import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { addressesIn } from "@markbase/shared/docs/markdown-rules";

// `https://example.com` written on its own, drawn as a link.
//
// It stays plain text in the document, so saving writes it back as it was
// rather than as `<https://example.com>`. DocEditor's handleClick opens it like
// any other link: it looks for the `<a>` that was clicked.

const key = new PluginKey<DecorationSet>("bareLinks");

function linksOf(doc: PMNode): DecorationSet {
  const found: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.spec.code) return false;
    if (!node.isText || node.marks.some((m) => m.type.name === "link" || m.type.name === "code")) return true;
    for (const { from, to, url } of addressesIn(node.text!)) {
      found.push(
        Decoration.inline(pos + from, pos + to, {
          nodeName: "a",
          href: url,
          target: "_blank",
          rel: "noopener noreferrer nofollow",
        })
      );
    }
    return true;
  });
  return DecorationSet.create(doc, found);
}

export const BareLinks = Extension.create({
  name: "bareLinks",
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: (_config, state) => linksOf(state.doc),
          apply: (tr, prev) => (tr.docChanged ? linksOf(tr.doc) : prev),
        },
        props: { decorations: (state) => key.getState(state) },
      }),
    ];
  },
});
