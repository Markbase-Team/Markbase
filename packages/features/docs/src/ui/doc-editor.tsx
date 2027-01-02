"use client";

import { intentFromClick, type OpenIntent } from "@markbase/shared/docs/workspace-tabs";

import {
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { isTextSelection } from "@tiptap/core";
import { DragHandle } from "@tiptap/extension-drag-handle-react";
import { NodeRange } from "@tiptap/extension-node-range";
import Placeholder from "@tiptap/extension-placeholder";
import { TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import {
  Bold,
  Check,
  Code,
  GripVertical,
  Heading1,
  Heading2,
  Highlighter,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Strikethrough,
  Table as TableIcon,
  Type,
  Underline,
  Unlink,
} from "lucide-react";
import {
  docExtensions,
  markdownToDoc,
  titleAbove,
  SelectAllShortcut,
  quoteAsRead,
  shownRangeIn,
  isMediaFileType,
  commentHighlightRanges,
  type AgentHere,
  type DocJSON,
  type CommentView,
} from "@markbase/shared/docs";
import type * as Y from "yjs";
import { useCrdtSync } from "./use-crdt-sync";
import { YUndo } from "./y-undo";
import { BareLinks } from "./bare-links";
import { INPUT_RULES, TypedMarkdown } from "./typed-markdown";
import { isPhoneUserAgent } from "@markbase/shared/host";
import { LinkTitles, WikiLink, type OpenWikiLink } from "./wiki-link";
import { CitationChip, citationAt } from "./citation-chip";
import { useVaultMedia } from "./use-vault-media";
import { isLocalDocId } from "./local-file-crdt";
import { CommentHighlight, commentHighlightKey } from "./comment-highlight";
import { applyLink, LinkShortcut } from "./link-shortcut";
import { MermaidBlock } from "./mermaid-block";
import { VideoEmbed } from "./video-embed";
import { ImageKeys } from "./image-keys";
import { ListBackspace } from "./list-backspace";
import { copiedMarkdown } from "./copied-markdown";
import { hasForeign, pasteWithForeign } from "./foreign-images";
import { cn } from "@markbase/ui/utils";
import {
  DocSearchHighlight,
  setSearch,
  stepSearch,
  clearSearch as clearDocSearch,
} from "./doc-search-highlight";
import { DocInlineChanges, setChangeMarks } from "./doc-inline-changes";
import { DocAgents, scrollToAgent, setAgentsHere } from "./doc-agents";
import { DocConflicts, setConflictMarks } from "./doc-conflicts";
import type { ConflictsView } from "./use-conflicts";
import { ChangesBar } from "./changes-bar";
import type { InlineChangesView } from "./use-inline-changes";
import { SlashCommand } from "./slash-command";
import { MentionCommand } from "./mention-command";
import { useAgentSessions } from "@markbase/ui/use-agent-sessions";
import { DocTitle } from "./doc-title";
import { PropertiesPanel } from "./properties-panel";
import "./tiptap.css";
import { useLatest } from "@markbase/ui/latest-ref";
import { useDocsPorts } from "./ports";
import { linkTarget } from "./link-target";
import { useSiteOrigin } from "./site-origin";

export type EditorSelection = {
  quote: string;
  from: number;
  to: number;
  version: number;
};

export type SearchStatus = { count: number; index: number };

export type DocEditorHandle = {
  // Scroll to (and briefly flash) the range matching a comment's quoted text.
  // Returns false when the quote can't be found in the current doc.
  // `caret` also puts the caret there, to change the passage.
  scrollToQuote: (quote: string, opts?: { caret?: boolean }) => boolean;
  // Bring an agent's cursor into view; false when it has none here.
  scrollToAgent: (name: string, ifHidden?: boolean) => boolean;
  // Find-in-document (Cmd+F): highlight matches of `term`, step through them, and
  // clear. Counts/index are 1-based (index 0 = no matches).
  search: (term: string) => SearchStatus;
  findNext: () => SearchStatus;
  findPrev: () => SearchStatus;
  clearSearch: () => void;
};

// WYSIWYG editor on the shared TipTap schema (same extensions client + server).
// Content syncs through the CRDT (doc_crdt snapshot + Realtime deltas), the same
// model the worker's vault syncs, so a browser edit and a local file edit
// converge. Selection → floating BubbleMenu toolbar.
/** The image and video files in a paste/drop, ignoring the text flavours of the same event. */
function mediaFilesFrom(data: DataTransfer | null): File[] {
  if (!data) return [];
  return Array.from(data.files).filter((f) => isMediaFileType(f.type));
}

/**
 * Upload each image or video, then insert it into the document.
 *
 * A video is the same image node, written `![clip.mp4](assets/clip.mp4)`; the
 * VideoEmbed node view draws it as a player (see video-embed.ts).
 *
 * Inserted as a URL because that is what a browser can paint; the media lens
 * rewrites it to a vault-relative path before it reaches the CRDT. A failed
 * upload inserts nothing — better a missing image than a link that 404s forever
 * in a document the user believes is saved.
 *
 * Images are INLINE nodes (they have to be, so markdown round-trips — see
 * extensions.ts), which means a heading will happily hold one. But a heading is
 * the doc's title, and "paste a screenshot" means "add a picture to the body",
 * never "cram it into the title". So when the cursor sits in a heading, drop the
 * images into their own paragraphs just AFTER it instead of inline within it.
 */
async function insertMedia(
  view: EditorView,
  files: File[],
  upload: (f: File) => Promise<string | null>,
  stillHere: () => boolean
): Promise<void> {
  const uploaded: Array<{ url: string; alt: string }> = [];
  for (const file of files) {
    const url = await upload(file);
    if (url) uploaded.push({ url, alt: file.name });
  }
  if (uploaded.length === 0 || !stillHere()) return;

  const { state } = view;
  const imageType = state.schema.nodes.image;
  if (!imageType) return;
  const image = (u: { url: string; alt: string }) => imageType.create({ src: u.url, alt: u.alt });

  const { $from } = state.selection;
  const paragraphType = state.schema.nodes.paragraph;
  if ($from.parent.type.name === "heading" && paragraphType) {
    // One paragraph per image, stacked right after the heading — never in the title.
    const paras = uploaded.map((u) => paragraphType.create(null, image(u)));
    const tr = state.tr.insert($from.after($from.depth), paras);
    // After the last of them, so that typing goes on there and a second paste comes second.
    tr.setSelection(TextSelection.near(tr.doc.resolve(tr.mapping.map($from.after($from.depth))), -1));
    view.dispatch(tr.scrollIntoView());
    return;
  }
  // Otherwise insert at the cursor (chaining keeps multiple pastes in order).
  let tr = state.tr;
  for (const u of uploaded) tr = tr.replaceSelectionWith(image(u), false);
  view.dispatch(tr.scrollIntoView());
}

/** The address of the link an event landed on, if any. */
const hrefAt = (event: Event): string | null =>
  (event.target as HTMLElement | null)?.closest?.("a")?.getAttribute("href") || null;

/** The selection toolbar's plugin, by which a transaction can show it. */
const TOOLBAR_KEY = "selectionToolbar";
type ToolbarState = Parameters<NonNullable<ComponentProps<typeof BubbleMenu>["shouldShow"]>>[0];

/** Where a document's title came from. Only "heading" may rename the file. */
export type DocTitleSource = "frontmatter" | "heading";

/**
 * The document's title as the editor sees it — the client-side mirror of
 * deriveTitle, and it must stay in step with it.
 *
 * The `source` is the important half. A frontmatter title is the document
 * telling us what it is called, which is worth SHOWING but must never rename the
 * file: a Hexo post named `prometheus-behind-nat-reverse-tunnel.md` declares the
 * title "Prometheus Behind NAT: Scraping Without Open Ports", and letting that
 * drive path-follows-title would rename the file out from under the blog that
 * builds it. Only an h1 the user typed at the top of the document is a rename.
 *
 * A heading anywhere else is a section, not a title. Taking the first heading of
 * any level is what renamed two posts to `The setup.md` and `TL;DR.md`.
 */
function titleOf(doc: PMNode): { title: string; source: DocTitleSource } | null {
  for (let i = 0; i < doc.childCount; i++) {
    const node = doc.child(i);
    if (i === 0 && node.type.name === "frontmatter") {
      const data = node.attrs.data as { title?: string } | null;
      const declared = typeof data?.title === "string" ? data.title.trim() : "";
      if (declared) return { title: declared, source: "frontmatter" };
      continue; // frontmatter without a title — an opening h1 may still name it
    }
    if (node.type.name === "heading" && node.attrs.level === 1) {
      const title = node.textContent.trim();
      return title ? { title, source: "heading" } : null;
    }
    return null; // body content reached; anything later is a section
  }
  return null;
}

const NO_AGENTS: readonly AgentHere[] = [];

export const DocEditor = forwardRef<
  DocEditorHandle,
  {
    docId: string;
    /** What the document is called: shown above a text that does not open with a title of its own. */
    title?: string;
    /** Which vault the doc lives in — media resolves against it (roadmap A6). */
    vaultId?: string | null;
    initialDoc: DocJSON;
    /**
     * Markdown to seed the CRDT with when the cloud has no snapshot for this doc
     * yet. NOT the content to display — `initialDoc` is the first frame, and the
     * CRDT overwrites it on bind. These are separate because the API no longer
     * derives display content for the editor (see `?derive=0`).
     */
    seedMarkdown: string;
    editable: boolean;
    /**
     * Who to credit for versions this editor records. Omitted, the history entry
     * says nothing about who wrote it — which is what it did before, and why a
     * file synced up from the vault could be credited to whoever had the doc open.
     */
    author?: string;
    stacked?: boolean;
    onSelectionChange?: (selection: EditorSelection | null) => void;
    /**
     * The document's title changed. `source` says where it came from, and only
     * "heading" may rename the file — see titleOf.
     */
    onTitleChange?: (title: string, source: DocTitleSource) => void;
    /** Follow a `[[wiki-link]]` or a link to another doc — resolve it in the
     *  vault and open it: in this tab on a click, a new one on ⌘/Ctrl-click. */
    onOpenWikiLink?: OpenWikiLink;
    /**
     * What changed since the reader's baseline (useInlineChanges), marked in
     * the text, with the bar that says what the marks are under it, and who
     * last checked it for the bar's "since" choice. Null: nothing to mark.
     */
    changes?: { view: InlineChangesView } | null;
    /** The passages another document contradicts (useConflicts), marked until a person says which stands. */
    conflicts?: ConflictsView | null;
    /** The agents on this document now (useAgentsHere), drawn as cursors. */
    agents?: readonly AgentHere[];
  }
>(function DocEditor(
  {
    docId,
    title,
    vaultId,
    initialDoc,
    seedMarkdown,
    editable,
    author,
    stacked,
    onSelectionChange,
    onTitleChange,
    onOpenWikiLink,
    changes = null,
    conflicts = null,
    agents = NO_AGENTS,
  },
  ref
) {
  // Images: the CRDT stores vault-relative paths, the editor shows signed URLs.
  const media = useVaultMedia(vaultId ?? null, docId);
  // The editor and its extensions are configured once and then keep running, so
  // everything they call has to be reached through a ref or it goes stale.
  const mediaRef = useLatest(media);
  const onSelectionChangeRef = useLatest(onSelectionChange);
  const onTitleChangeRef = useLatest(onTitleChange);
  const onOpenWikiLinkRef = useLatest(onOpenWikiLink);
  const linkTitle = useContext(LinkTitles);
  const linkTitleRef = useLatest(linkTitle);
  // Where external links go — the browser, or on the desktop the shell, which
  // is the only thing that can follow a `file://` link from an http: page. A
  // ref, because the click handler below is captured once by the editor.
  const linksRef = useLatest(useDocsPorts().links);
  const siteOriginRef = useLatest(useSiteOrigin());
  const lastTitleRef = useRef<string | null>(null);

  // The bound doc's Y.UndoManager (from the warm pool), pointed here by
  // useCrdtSync on each bind so YUndo's ⌘Z drives the right doc's stack.
  const undoRef = useRef<Y.UndoManager | null>(null);
  // Re-render on selection so the BubbleMenu's active states stay in sync.
  const [, forceTick] = useState(0);
  const [commentThreads, setCommentThreads] = useState<CommentView[]>([]);
  // The imperative handle's methods and ⌘K are called long after the render that
  // made them, so they reach the editor through a ref rather than closing over it.
  const editorRef = useRef<Editor | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const linkOpenRef = useLatest(linkOpen);
  const [linkValue, setLinkValue] = useState("");

  // The @mention roster. Guests (share links) get a 401 and an empty list, which
  // the menu renders as "no agent sessions". A file on disk has no API to ask
  // and does not ask.
  const { sessions: agentSessions } = useAgentSessions(!isLocalDocId(docId));
  const agentSessionsRef = useLatest(agentSessions);

  // ⌘K: show the toolbar, then its link box. The toolbar has to be in the page
  // first, or the box could not take the focus.
  const openLinkBox = useCallback(() => {
    const ed = editorRef.current;
    if (!ed) return;
    for (const step of ["show", "updatePosition"]) ed.view.dispatch(ed.state.tr.setMeta(TOOLBAR_KEY, step));
    const href = ed.getAttributes("link").href;
    setLinkValue(typeof href === "string" ? href : "");
    setLinkOpen(true);
  }, []);
  // A toolbar that went away comes back with its buttons, not a half-typed address.
  const toolbarOptions = useMemo(() => ({ onHide: () => setLinkOpen(false) }), []);

  // On selected text, as by default, and at a bare cursor while its address is being typed.
  const showToolbar = useCallback(
    ({ editor: ed, view, state, element, from, to }: ToolbarState) => {
      const inToolbar = element.contains(document.activeElement);
      if (!ed.isEditable || !(inToolbar || view.hasFocus())) return false;
      const { doc, selection } = state;
      const selected = !selection.empty && (!isTextSelection(selection) || doc.textBetween(from, to) !== "");
      return selected || (inToolbar && linkOpenRef.current);
    },
    [linkOpenRef]
  );

  // Named callbacks rather than inline closures: an extension is configured once
  // and reads these later, and pulled out like this it is obvious they are
  // deferred — to a reader and to the lint that checks ref access.
  const getSessions = useCallback(() => agentSessionsRef.current, [agentSessionsRef]);
  const getUndoManager = useCallback(() => undoRef.current, []);
  const navigateWikiLink = useCallback(
    (target: string, intent: OpenIntent) => onOpenWikiLinkRef.current?.(target, intent),
    [onOpenWikiLinkRef]
  );
  const titleOfLink = useCallback((target: string) => linkTitleRef.current(target), [linkTitleRef]);

  const followLink = useCallback(
    (href: string, intent: OpenIntent, quote?: string) => {
      const link = linkTarget(href, window.location.href, siteOriginRef.current);
      const open = onOpenWikiLinkRef.current;
      if (link.kind === "document" && open) open(link.target, intent, quote);
      // A page showing one document (a share link, a file's window) has no tabs to open another in.
      else if (link.kind === "outside" || link.url) linksRef.current.openExternal(link.kind === "outside" ? href : link.url!);
    },
    [onOpenWikiLinkRef, linksRef, siteOriginRef]
  );

  // One editor shows many documents in turn. A paste that waited for an upload
  // asks whether it is still showing the one it was made in.
  const stillHere = useCallback(() => {
    const { lens } = mediaRef.current;
    return () => mediaRef.current.lens === lens;
  }, [mediaRef]);

  const editor = useEditor({
    editable,
    immediatelyRender: false,
    /* eslint-disable react-hooks/refs -- These getters are STORED by configure(),
       not called by it: TipTap merges options into the extension and ProseMirror
       invokes them later, from a keystroke or a suggestion menu. The rule cannot
       see past the call, and reading the ref is the whole point — the extension
       is built once and must not capture the render it was built in. */
    extensions: [
      ...docExtensions,
      // `**bold**`, `[link](url)`, `- [ ] `… typed as text become what they mean.
      TypedMarkdown,
      Placeholder.configure({
        placeholder: "Write, '/' for blocks, '@' to mention an agent…",
      }),
      SlashCommand,
      // The roster loads async, so hand the suggestion a getter (not a snapshot).
      MentionCommand.configure({ getSessions: getSessions }),
      // NodeRange powers the drag-handle's block selection/reordering.
      NodeRange,
      // …and gives Cmd/Ctrl+A back to an ordinary select-all.
      SelectAllShortcut,
      CommentHighlight,
      // ```mermaid draws as a diagram; its source appears when the cursor is in it.
      MermaidBlock,
      // `![clip](assets/clip.mp4)` plays as a video; the registry knows which URLs are videos.
      VideoEmbed.configure({ isVideo: (src) => mediaRef.current.isVideo(src) }),
      // Backspace beside an image selects it before it deletes it.
      ImageKeys,
      // Backspace before an image in a list joins it to the item above.
      ListBackspace,
      DocSearchHighlight,
      // What changed since the reader's baseline, marked in the text.
      DocInlineChanges,
      // Where another document says otherwise.
      DocConflicts,
      // Where the agents are, and their edits as they are written.
      DocAgents,
      // ⌘Z/⌘⇧Z → the bound doc's Y.UndoManager (PM history is off).
      YUndo.configure({ getManager: getUndoManager }),
      // `[[wiki-link]]` → ⌘/Ctrl+click opens the referenced doc.
      WikiLink.configure({ onNavigate: navigateWikiLink, titleOf: titleOfLink }),
      // A bare https://… is drawn as a link.
      BareLinks,
      LinkShortcut.configure({ onOpen: openLinkBox }),
      // `[title](doc): "quote"` → a chip with the quote as its tooltip; click opens the passage.
      CitationChip,
    ],
    /* eslint-enable react-hooks/refs */
    enableInputRules: INPUT_RULES,
    content: initialDoc,
    editorProps: {
      attributes: { class: "prose prose-sm max-w-none min-h-full" },
      /**
       * Copy out as markdown, not as ProseMirror's plain text.
       *
       * The default joins every block with a blank line — `textBetween(from, to,
       * "\n\n")` — so a five-item list pasted elsewhere arrived with a blank line
       * between each item, and headings and emphasis were gone entirely. What is
       * on screen IS markdown here; copying it should hand over the markdown.
       *
       * Serializing a SLICE, not the document: a partial selection cuts nodes
       * open, and `slice.content` is the fragment that survived that cut, which
       * is what the user actually highlighted.
       */
      clipboardTextSerializer: (slice) => mediaRef.current.lens.toStorage(copiedMarkdown(slice)),
      // A link to another document opens that document; anything else goes to
      // the host. See linkTarget for which is which.
      handleClick(view, pos, event) {
        const href = hrefAt(event);
        if (!href) return false;
        event.preventDefault();
        followLink(href, intentFromClick(event), citationAt(view.state, pos)?.quotes[0]);
        return true;
      },
      handleDOMEvents: {
        // In a document you can only read, the browser follows a link by itself
        // as well, into a new browser tab. handleClick has already followed it
        // (on mouseup), except for Enter on a focused link, which has no mouse
        // and so no `detail`. Shift-click stays the browser's.
        click(_view, event) {
          const href = hrefAt(event);
          if (!href || event.shiftKey) return false;
          event.preventDefault();
          if (event.detail === 0) followLink(href, intentFromClick(event));
          return false;
        },
      },
      // Pasting/dropping an image or video: ProseMirror would otherwise insert a blob: URL
      // that dies with the tab. Upload instead, and insert the signed URL — the
      // lens rewrites it to `assets/…` on its way into the CRDT, so what
      // persists is a path, not a link to our storage.
      handlePaste(view, event, slice) {
        const files = mediaFilesFrom(event.clipboardData);
        if (files.length === 0) return pasteWithForeign(view, event, slice, mediaRef.current, stillHere());
        event.preventDefault();
        void insertMedia(view, files, mediaRef.current.upload, stillHere());
        return true;
      },
      handleDrop(view, event, slice, moved) {
        // An image dragged from this document is moved, not uploaded again: the
        // browser puts a file in the event for it as well.
        if (moved) return false;
        const files = mediaFilesFrom(event.dataTransfer);
        if (files.length === 0 && !hasForeign(slice, mediaRef.current)) return false;
        event.preventDefault();
        // Where it was dropped, not where the cursor happened to be.
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
        if (at) view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(at.pos))));
        if (files.length === 0) return pasteWithForeign(view, event, slice, mediaRef.current, stillHere());
        void insertMedia(view, files, mediaRef.current.upload, stillHere());
        return true;
      },
    },
    onUpdate({ editor: ed }) {
      // Live tab title: frontmatter `title`, else an opening h1 (matches the
      // server's deriveTitle). Keeps the Tabs panel current as the user edits.
      if (onTitleChangeRef.current) {
        const derived = titleOf(ed.state.doc);
        if (derived && derived.title !== lastTitleRef.current) {
          lastTitleRef.current = derived.title;
          onTitleChangeRef.current(derived.title, derived.source);
        }
      }
    },
    onSelectionUpdate({ editor: ed }) {
      forceTick((t) => t + 1);
      const sel = ed.state.selection;
      onSelectionChangeRef.current?.(
        sel.empty
          ? null
          : {
              quote: ed.state.doc.textBetween(sel.from, sel.to, " "),
              from: sel.from,
              to: sel.to,
              // Comments anchor by quoted text, not step positions — version unused.
              version: 0,
            }
      );
    },
  });
  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  // Bind the editor's content to the CRDT.
  useCrdtSync(
    editor,
    docId,
    seedMarkdown,
    true,
    media.lens,
    media.version,
    author,
    setCommentThreads,
    undoRef
  );

  // On rebind to a different doc (the same editor instance is reused across tab
  // switches), drop the previous doc's comment highlights and title memo at once
  // — the new doc's threads arrive via useCrdtSync's watcher a beat later.
  //
  // Adjusted during render rather than in an effect. The usual answer, a `key`
  // that remounts, is the one thing this surface must not do: reusing the editor
  // across a switch is what makes the switch instant. React's documented
  // alternative is this — compare against the id the state belongs to, and reset
  // on the spot — which re-renders before anything paints instead of showing the
  // old document's comments for a frame first.
  const [threadsDocId, setThreadsDocId] = useState(docId);
  if (threadsDocId !== docId) {
    setThreadsDocId(docId);
    setCommentThreads([]);
  }
  useEffect(() => {
    lastTitleRef.current = null;
  }, [docId, lastTitleRef]);

  // useEditor preserves the editor's CURRENT editability across option changes,
  // so when this reused instance rebinds to a doc of a different capability
  // (e.g. your own doc → a view-only shared doc), push the new value through.
  useEffect(() => {
    editor?.setEditable(editable);
  }, [editor, editable]);

  // CRDT comments (roadmap B1): highlight the unresolved, non-orphaned threads'
  // current text. The threads already carry the live quote (resolved from the
  // relative-position anchor), so shownRangeIn maps it to editor positions
  // — no second coordinate system.
  useEffect(() => {
    if (!editor) return;
    const ranges = commentHighlightRanges(commentThreads, editor.getJSON() as DocJSON);
    editor.view.dispatch(editor.state.tr.setMeta(commentHighlightKey, { ranges }));
  }, [editor, commentThreads]);

  // The marks follow the timeline's answer; a document that changed on
  // another device is re-marked when the next answer comes.
  const marks = changes?.view.marks ?? null;
  useEffect(() => {
    if (editor) setChangeMarks(editor, marks);
  }, [editor, marks]);

  useEffect(() => {
    if (editor) setAgentsHere(editor, agents);
  }, [editor, agents]);

  // The vault's titles arrived or changed: its links are drawn again.
  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.view.updateState(editor.state);
  }, [editor, linkTitle]);

  const contradicted = conflicts?.conflicts;
  const chooseConflict = conflicts?.choose;
  useEffect(() => {
    if (!editor || !contradicted || !chooseConflict) return;
    setConflictMarks(editor, contradicted, {
      choose: chooseConflict,
      open: (c) => onOpenWikiLinkRef.current?.(c.other.id, "current", quoteAsRead(c.other.quote)),
    });
  }, [editor, contradicted, chooseConflict, onOpenWikiLinkRef]);

  useImperativeHandle(
    ref,
    () => ({
      scrollToQuote: (quote: string, opts?: { caret?: boolean }) => {
        const ed = editorRef.current;
        if (!ed || !quote) return false;
        const anchor = shownRangeIn(ed.state.doc, quote);
        if (!anchor) return false;
        const { from, to } = anchor;
        // Not on a phone, where the caret brings up the keyboard over the passage.
        if (opts?.caret && ed.isEditable && !isPhoneUserAgent(navigator.userAgent)) {
          ed.commands.setTextSelection(from);
          ed.view.focus();
        }
        // Flash the range so it's obvious where the comment points.
        ed.view.dispatch(
          ed.state.tr.setMeta(commentHighlightKey, { active: { from, to } })
        );
        const at = ed.view.domAtPos(from);
        const node =
          at.node.nodeType === Node.TEXT_NODE
            ? at.node.parentElement
            : (at.node as HTMLElement);
        node?.scrollIntoView({ behavior: "smooth", block: "center" });
        window.setTimeout(() => {
          const cur = editorRef.current;
          cur?.view.dispatch(
            cur.state.tr.setMeta(commentHighlightKey, { active: null })
          );
        }, 1600);
        return true;
      },
      scrollToAgent: (name: string, ifHidden?: boolean) => (editorRef.current ? scrollToAgent(editorRef.current, name, ifHidden) : false),
      search: (term: string) => {
        const ed = editorRef.current;
        if (!ed) return { count: 0, index: 0 };
        return setSearch(ed, term);
      },
      findNext: () => {
        const ed = editorRef.current;
        if (!ed) return { count: 0, index: 0 };
        return stepSearch(ed, 1);
      },
      findPrev: () => {
        const ed = editorRef.current;
        if (!ed) return { count: 0, index: 0 };
        return stepSearch(ed, -1);
      },
      clearSearch: () => {
        const ed = editorRef.current;
        if (ed) clearDocSearch(ed);
      },
    }),
    [editorRef]
  );

  return (
    <div className={stacked ? "" : "flex h-full min-h-0 flex-col"}>
      {editor && editable && (
        <BubbleMenu editor={editor} pluginKey={TOOLBAR_KEY} options={toolbarOptions} shouldShow={showToolbar} className="flex items-center gap-0.5 rounded-md border bg-popover p-1 shadow-md">
          {linkOpen ? (
            <form
              className="flex items-center gap-1"
              onSubmit={(e) => {
                e.preventDefault();
                applyLink(editor, linkValue);
                setLinkOpen(false);
              }}
            >
              <input
                autoFocus
                value={linkValue}
                onChange={(e) => setLinkValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Escape") return;
                  setLinkOpen(false);
                  editor.commands.focus();
                }}
                placeholder="https://…"
                className="w-56 rounded bg-transparent px-1.5 py-0.5 text-sm outline-none"
              />
              <TB label="Apply" onClick={() => { applyLink(editor, linkValue); setLinkOpen(false); }}>
                <Check className="size-4" />
              </TB>
              <TB label="Remove link" onClick={() => { editor.chain().focus().unsetLink().run(); setLinkOpen(false); }}>
                <Unlink className="size-4" />
              </TB>
            </form>
          ) : (
            <>
          <TB label="Bold" active={editor.isActive("bold")} onClick={() => editor.chain().focus().toggleBold().run()}>
            <Bold className="size-4" />
          </TB>
          <TB label="Italic" active={editor.isActive("italic")} onClick={() => editor.chain().focus().toggleItalic().run()}>
            <Italic className="size-4" />
          </TB>
          <TB label="Underline (⌘/Ctrl+U)" active={editor.isActive("underline")} onClick={() => editor.chain().focus().toggleUnderline().run()}>
            <Underline className="size-4" />
          </TB>
          <TB label="Strikethrough" active={editor.isActive("strike")} onClick={() => editor.chain().focus().toggleStrike().run()}>
            <Strikethrough className="size-4" />
          </TB>
          <TB label="Highlight" active={editor.isActive("highlight")} onClick={() => editor.chain().focus().toggleHighlight().run()}>
            <Highlighter className="size-4" />
          </TB>
          <TB label="Code" active={editor.isActive("code")} onClick={() => editor.chain().focus().toggleCode().run()}>
            <Code className="size-4" />
          </TB>
          <TB
            label="Link (⌘/Ctrl+K)"
            active={editor.isActive("link")}
            onClick={openLinkBox}
          >
            <Link2 className="size-4" />
          </TB>
          <span className="mx-0.5 h-4 w-px bg-border" />
          <TB label="Normal text" active={editor.isActive("paragraph")} onClick={() => editor.chain().focus().setParagraph().run()}>
            <Type className="size-4" />
          </TB>
          <TB label="Heading 1" active={editor.isActive("heading", { level: 1 })} onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}>
            <Heading1 className="size-4" />
          </TB>
          <TB label="Heading 2" active={editor.isActive("heading", { level: 2 })} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>
            <Heading2 className="size-4" />
          </TB>
          <span className="mx-0.5 h-4 w-px bg-border" />
          <TB label="Bullet list" active={editor.isActive("bulletList")} onClick={() => editor.chain().focus().toggleBulletList().run()}>
            <List className="size-4" />
          </TB>
          <TB label="Numbered list" active={editor.isActive("orderedList")} onClick={() => editor.chain().focus().toggleOrderedList().run()}>
            <ListOrdered className="size-4" />
          </TB>
          <TB label="Task list" active={editor.isActive("taskList")} onClick={() => editor.chain().focus().toggleTaskList().run()}>
            <ListChecks className="size-4" />
          </TB>
          <TB label="Table" onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>
            <TableIcon className="size-4" />
          </TB>
            </>
          )}
        </BubbleMenu>
      )}
      {editor && <PropertiesPanel key={docId} editor={editor} editable={editable} docId={docId} vaultId={vaultId} />}
      {editor && title && <EditorTitle editor={editor} title={title} seedMarkdown={seedMarkdown} />}
      {editor && editable && (
        <DragHandle
          editor={editor}
          className="flex cursor-grab items-center rounded p-0.5 text-muted-foreground hover:bg-muted active:cursor-grabbing"
        >
          <GripVertical className="size-4" />
        </DragHandle>
      )}
      <EditorContent
        editor={editor}
        className={
          stacked
            ? "relative py-2 pl-6 pr-4"
            : "quiet-scrollbar relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto py-2 pl-6 pr-4 [scrollbar-gutter:stable]"
        }
      />
      {/* Under the text, not over it: the answer comes after the text, and a bar above would push the page down when it did. */}
      {changes && <ChangesBar view={changes.view} />}
    </div>
  );
});

/** The title above the text, for as long as the text does not open with one. */
function EditorTitle({ editor, title, seedMarkdown }: { editor: Editor; title: string; seedMarkdown: string }) {
  // The editor is empty until the document is there: until then its saved text
  // says, so that a title does not come and go above one that has its own.
  const fromSeed = useMemo(() => titleAbove(markdownToDoc(seedMarkdown), title), [seedMarkdown, title]);
  const shown = useEditorState({ editor, selector: ({ editor: ed }) => (ed.isEmpty ? fromSeed : titleAbove(ed.state.doc, title)) });
  if (!shown) return null;
  // The text's own top padding comes after: taken back, so that it follows as after an h1.
  return (
    <div className="-mb-2 pt-2 pr-4 pl-6">
      <DocTitle title={shown} />
    </div>
  );
}

function TB({
  onClick,
  active,
  label,
  children,
}: {
  onClick: () => void;
  active?: boolean;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        "rounded p-1 hover:bg-muted",
        active ? "bg-muted text-foreground" : "text-muted-foreground"
      )}
    >
      {children}
    </button>
  );
}
