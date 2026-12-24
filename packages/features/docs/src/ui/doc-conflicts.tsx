"use client";

import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { ArrowUpRight, GitCompareArrows } from "lucide-react";
import { quoteAsRead, quoteRangeIn, type ConflictChoice, type DocConflict } from "@markbase/shared/docs";
import { Badge } from "@markbase/ui/badge";
import { Button } from "@markbase/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@markbase/ui/popover";
import type { ConflictsView } from "./use-conflicts";

// A passage another document contradicts, marked in the text itself and never
// written into it: decorations only. It has a look of its own (violet, a
// dashed line under it), because it is neither a comment nor a tracked
// change: nothing was changed, and nobody knows yet which document is right.
//
// The chip after the passage names the other document. It opens to both
// passages side by side, and the person keeps one: the other document's text
// follows. Or both, when they do not contradict each other after all.

/** What the marks do when used. */
export interface ConflictActions {
  choose: ConflictsView["choose"];
  /** Open the other document at its passage. */
  open: (conflict: DocConflict) => void;
}

function Side({ name, quote, newer, onKeep, busy, children }: { name: string; quote: string; newer: boolean; onKeep: (() => void) | null; busy: boolean; children?: React.ReactNode }) {
  return (
    <div className="rounded-lg border p-3">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        {children ?? <span className="font-medium">{name}</span>}
        {newer && <Badge variant="secondary">Newer</Badge>}
      </div>
      <p className="mt-1.5 max-h-32 overflow-y-auto break-words">{quote}</p>
      {onKeep && (
        <Button size="sm" variant="outline" className="mt-2.5" disabled={busy} onClick={onKeep} aria-label={`Keep what ${name} says`}>
          Keep this
        </Button>
      )}
    </div>
  );
}

/** The chip after the passage, and what it opens to. */
export function ConflictChip({ conflict, actions }: { conflict: DocConflict; actions: ConflictActions }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const can = (keep: ConflictChoice) => conflict.choices.includes(keep);
  const keep = (choice: ConflictChoice) => async () => {
    setBusy(true);
    await actions.choose(conflict, choice);
    setBusy(false);
    setOpen(false);
  };
  const keeps = can("this") || can("other");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className="doc-conflict-chip">
        <GitCompareArrows aria-hidden="true" />
        <span>Conflicts with {conflict.other.title}</span>
      </PopoverTrigger>
      <PopoverContent className="space-y-3" data-testid="conflict">
        <div>
          <p className="font-medium">{keeps ? "Which one is right?" : "These two disagree"}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{conflict.reason}</p>
        </div>
        <Side name="This document" quote={quoteAsRead(conflict.quote)} newer={conflict.newer === "this"} busy={busy} onKeep={can("this") ? keep("this") : null} />
        <Side name={conflict.other.title} quote={quoteAsRead(conflict.other.quote)} newer={conflict.newer === "other"} busy={busy} onKeep={can("other") ? keep("other") : null}>
          <button
            type="button"
            className="inline-flex min-w-0 items-center gap-0.5 font-medium text-foreground hover:underline"
            onClick={() => {
              setOpen(false);
              actions.open(conflict);
            }}
          >
            <span className="truncate">{conflict.other.title}</span>
            <ArrowUpRight className="size-3.5 shrink-0" />
          </button>
        </Side>
        {can("both") && (
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">{keeps ? "The other document is updated to match." : "Edit the one that is wrong."}</p>
            <Button size="sm" variant="ghost" disabled={busy} onClick={keep("both")}>
              Both are right
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

interface Marks {
  conflicts: readonly DocConflict[];
  actions: ConflictActions;
}

const conflictsKey = new PluginKey<{ marks: Marks | null; deco: DecorationSet }>("docConflicts");

/** The chip as an element ProseMirror can place: a React root of its own. */
function chipElement(conflict: DocConflict, actions: ConflictActions): HTMLElement {
  const host = document.createElement("span");
  host.contentEditable = "false";
  host.className = "doc-conflict-host";
  const root = createRoot(host);
  root.render(<ConflictChip conflict={conflict} actions={actions} />);
  roots.set(host, () => root.unmount());
  return host;
}
const roots = new WeakMap<Node, () => void>();

/** The marks where the passages are now. One whose words are not in the text any more has none. */
function decorate(doc: PMNode, marks: Marks): DecorationSet {
  const decos = marks.conflicts.flatMap((conflict) => {
    const at = quoteRangeIn(doc, quoteAsRead(conflict.quote));
    if (!at) return [];
    return [
      Decoration.inline(at.from, at.to, { class: "doc-conflict" }),
      Decoration.widget(at.to, () => chipElement(conflict, marks.actions), {
        side: 1,
        key: `conflict:${JSON.stringify(conflict)}`,
        ignoreSelection: true,
        stopEvent: () => true,
        // Not at once: React may be in the middle of the render that took the mark away.
        destroy: (host) => void setTimeout(() => roots.get(host)?.()),
      }),
    ];
  });
  return DecorationSet.create(doc, decos);
}

export const DocConflicts = Extension.create({
  name: "docConflicts",
  addProseMirrorPlugins() {
    return [
      new Plugin<{ marks: Marks | null; deco: DecorationSet }>({
        key: conflictsKey,
        state: {
          init: () => ({ marks: null, deco: DecorationSet.empty }),
          apply(tr, prev) {
            const next = tr.getMeta(conflictsKey) as Marks | undefined;
            if (!next && !tr.docChanged) return prev;
            const marks = next ?? prev.marks;
            return { marks, deco: marks?.conflicts.length ? decorate(tr.doc, marks) : DecorationSet.empty };
          },
        },
        props: {
          decorations: (state) => conflictsKey.getState(state)?.deco,
        },
      }),
    ];
  },
});

/** Mark these conflicts in the text. */
export function setConflictMarks(editor: Editor, conflicts: readonly DocConflict[], actions: ConflictActions): void {
  editor.view.dispatch(editor.state.tr.setMeta(conflictsKey, { conflicts, actions } satisfies Marks));
}
