"use client";

import { useEffect, useRef, useState } from "react";
import { TourPointer, type TourRect } from "@markbase/ui/tour-pointer";
import { TOUR_FAQ_TITLE, TOUR_LINK_LINE, TOUR_OUTDATED_LINE } from "@markbase/shared/docs";
import { docsFunnel } from "../funnels";
import { readLocal, removeLocal, writeLocal } from "./local-store";

// The tour a new account gets before it is asked to connect an agent: what an
// agent does to a document, tried on the document it arrives with (the server
// writes it, with an agent's edits in it: server/welcome.ts).
//
// Nothing here is a demonstration. Each step points at a real control of the
// page and is over when the person has used it, so accepting a change in the
// tour accepts it. The page stays usable throughout. A step whose control is
// gone (they accepted everything at once, or tidied the document up) is passed
// over, so the tour can never be stuck.

export interface TourStep {
  id: string;
  title: string;
  body: string;
  /** What it says instead in the Mac app, whose menu has no Download. */
  desktop?: { title: string; body: string };
  /** The control to use, now; null while it is not on the page. */
  find: () => Element | null;
  /** The open menu or panel the control is in, for the card to stand beside. */
  beside?: () => Element | null;
  /** Over as soon as this is on the page, however it came to be. Without it: over when the control is clicked. */
  until?: () => Element | null;
  /** The control is inside something the step before opened: if that was closed, open it again. */
  opened?: boolean;
  /** The agent makes the change this step is about while they watch, once this is on the page and the control is not. */
  live?: () => Element | null;
}

/** The first of these on the screen. Documents viewed before stay mounted, hidden. */
export function shown(selector: string, holds?: string): Element | null {
  for (const el of document.querySelectorAll(selector)) {
    if (el.getClientRects().length > 0 && (holds === undefined || el.textContent?.includes(holds))) return el;
  }
  return null;
}

/** The mark on a changed line. While an agent types the change, the page keeps the mark's place but hides it: not there yet. */
const change = (line: string) => () => {
  const mark = shown(".ProseMirror .doc-change", line)?.querySelector(".doc-change-chip > summary");
  return mark && getComputedStyle(mark).visibility !== "hidden" ? mark : null;
};
const openChange = (line: string) => () => shown(".ProseMirror .doc-change", line)?.querySelector(".doc-change-chip[open] .doc-change-pop") ?? null;
const accept = (line: string) => () => openChange(line)()?.querySelector(".doc-change-review-accept") ?? null;
const conflict = () => shown("[data-testid=conflict]");
/** Under a dialog, or a drawer of a phone, that covers the page: the pointer waits. One in the drawer (the way back, in the file list) is not. */
const covered = (el: Element | null) => !el?.closest("[role=dialog]") && shown("[data-slot=dialog-overlay], [data-slot=sheet-overlay]") !== null;
const docMenu = () => shown("[role=menu]");
/** A control of the top strip, by its label. */
const strip = (label: string) => () => shown(`button[aria-label="${label}"]`);

export const TOUR_STEPS: readonly TourStep[] = [
  {
    id: "link",
    title: "Your agent added a missing link",
    body: "Everything an agent changes is marked with its name. Click to see this one.",
    find: change(TOUR_LINK_LINE),
    live: () => shown(".ProseMirror p", TOUR_LINK_LINE),
    until: accept(TOUR_LINK_LINE),
  },
  {
    id: "accept_link",
    title: "You have the last word",
    body: "Accept it to keep the link, or reject it to put the line back.",
    find: accept(TOUR_LINK_LINE),
    beside: openChange(TOUR_LINK_LINE),
    opened: true,
  },
  {
    id: "outdated",
    title: "It keeps old facts up to date",
    body: `The ${TOUR_FAQ_TITLE} says 80 people now, so your agent fixed the number here.`,
    find: change(TOUR_OUTDATED_LINE),
    until: accept(TOUR_OUTDATED_LINE),
  },
  {
    id: "accept_outdated",
    title: "Accept the new number",
    body: "The old one is struck through, so you can see exactly what changed.",
    find: accept(TOUR_OUTDATED_LINE),
    beside: openChange(TOUR_OUTDATED_LINE),
    opened: true,
  },
  {
    id: "conflict",
    title: "Two documents disagree",
    body: "Markbase finds where your documents contradict each other. Compare the two.",
    find: () => shown(".ProseMirror .doc-conflict-chip"),
    until: conflict,
  },
  {
    id: "settle_conflict",
    title: "Keep the right one",
    body: "Pick a date, and the other document is updated to match.",
    find: () => conflict()?.querySelector("button[aria-label^='Keep what']") ?? null,
    beside: conflict,
    opened: true,
  },
  {
    id: "menu",
    title: "Ready to share it?",
    body: "Everything you can do with a finished document is in this menu.",
    find: strip("Document actions"),
    until: docMenu,
  },
  {
    id: "activity",
    title: "Share, publish or download",
    body: "Share invites people or makes a link. Publish turns it into a web page. Download saves the markdown. Next, open the timeline to see every change and who made it.",
    desktop: {
      title: "Share or publish",
      body: "Share invites people or makes a link. Publish turns it into a web page. Next, open the timeline to see every change and who made it.",
    },
    find: strip("Timeline"),
    beside: docMenu,
  },
  {
    id: "comments",
    title: "Talk it over in comments",
    body: "People and agents ask questions here without touching the text.",
    find: strip("Comments"),
  },
  {
    id: "agents",
    title: "Now do this with your own agent",
    body: "Connect the one you already use, and it works on your documents like this.",
    find: strip("Open in agent"),
  },
];

/** They followed a link, or opened another document: the way back, until they take it. */
const comeBack = (docTitle: string): TourStep => ({
  id: "come_back",
  title: "Pick up where you left off",
  body: "Open this document again to carry on.",
  find: () => shown("li > button", docTitle),
});

/** How long a control may be missing before the tour goes on without it. The page may still be drawing it. */
const MISSING_MS = 2_000;
/** The first one waits for the document itself, and an agent's changes in it, to load. */
const FIRST_MISSING_MS = 12_000;

/** Where a person was, so that a reload does not start them over. Per account, on this device. */
const placeKey = (userId: string | null) => `mb:tour:${userId ?? ""}`;

export function startOfTour(userId: string | null): number {
  const id = readLocal(placeKey(userId));
  return Math.max(0, TOUR_STEPS.findIndex((s) => s.id === id));
}

const rectOf = (el: Element | null): TourRect | null => {
  if (!el) return null;
  const { left, top, width, height } = el.getBoundingClientRect();
  return { left, top, width, height };
};
const same = (a: TourRect | null, b: TourRect | null) =>
  a === b || (!!a && !!b && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height);

export function OnboardingTour({
  userId,
  surface,
  docTitle,
  onDoc,
  playEdit,
  part = "all",
  onLast,
  onDone,
}: {
  userId: string | null;
  surface: "web" | "desktop";
  /** The document the tour is in, and whether it is the one on the screen. */
  docTitle: string;
  onDoc: boolean;
  /** Have the agent make its live edit in the document. */
  playEdit: () => Promise<void>;
  /** "document": up to the last step, on the agent button, which waits for something else to be shown first. "waiting": it is being shown. */
  part?: "document" | "waiting" | "all";
  /** In "document": only the last step is left. */
  onLast?: () => void;
  /** The last step is done: they pressed the agent button. */
  onDone: () => void;
}) {
  const [index, setIndex] = useState(() => startOfTour(userId));
  const [at, setAt] = useState<{ target: TourRect | null; beside: TourRect | null }>({ target: null, beside: null });
  /** A control has been found: from here on the page is loaded. */
  const [began, setBegan] = useState(false);
  const beganRef = useRef(false);
  /** Steps told to the funnel. Going back to reopen something is not a second visit. */
  const told = useRef(new Set<string>());
  const started = useRef(false);
  /** The agent's live edit: null until it is asked for. */
  const edit = useRef<"coming" | "made" | "failed" | null>(null);
  const step = TOUR_STEPS[index];
  // The last step's control is there whichever document is open.
  const last = index === TOUR_STEPS.length - 1;
  const held = last && part !== "all";
  const elsewhere = !onDoc && !last;
  const away = elsewhere && began;

  const skipped = useRef(false);
  const end = () => {
    if (!skipped.current) docsFunnel.track("tour.finish", surface, { step: step.id });
    removeLocal(placeKey(userId));
    onDone();
  };
  /** To the last step, not out: whoever skips still sees where their agent is. */
  const skip = () => {
    skipped.current = true;
    docsFunnel.track("tour.skip", surface, { step: step.id });
    setIndex(TOUR_STEPS.length - 1);
  };
  const endRef = useRef(end);
  const playRef = useRef(playEdit);
  const lastRef = useRef(onLast);
  useEffect(() => {
    endRef.current = end;
    playRef.current = playEdit;
    lastRef.current = onLast;
  });

  useEffect(() => {
    writeLocal(placeKey(userId), step.id);
    if (held) return;
    const go = (to: number) => (to < TOUR_STEPS.length ? setIndex(to) : endRef.current());
    let missingSince: number | null = null;
    let frame = 0;
    let over = false;
    const next = (to: number) => {
      if (over) return;
      over = true;
      go(to);
    };
    const start = () => {
      if (started.current) return;
      started.current = true;
      docsFunnel.track("tour.start", surface, { step: step.id });
    };
    const look = (now: number) => {
      if (over) return;
      if (elsewhere) {
        const way = beganRef.current ? comeBack(docTitle).find() : null;
        const back = covered(way) ? null : rectOf(way);
        setAt((prev) => (same(prev.target, back) && !prev.beside ? prev : { target: back, beside: null }));
        frame = requestAnimationFrame(look);
        return;
      }
      if (step.until?.()) return next(index + 1);
      const el = step.find();
      if (el) {
        missingSince = null;
        if (!told.current.has(step.id)) {
          start();
          told.current.add(step.id);
          docsFunnel.track("tour.step", surface, { step: step.id });
          // To the middle: what it opens, and the card, need room around it.
          el.scrollIntoView?.({ block: "center", behavior: "smooth" });
        }
        if (!beganRef.current) {
          beganRef.current = true;
          setBegan(true);
        }
      } else if (edit.current === null && step.live?.()) {
        edit.current = "coming";
        start();
        playRef.current().then(
          () => (edit.current = "made"),
          () => (edit.current = "failed")
        );
      } else if (step.live && edit.current === "failed") {
        // Nothing to point at, nor in the step after, which is about the same change.
        return next(index + 2);
      } else if (!(step.live && edit.current === "coming")) {
        missingSince ??= now;
        const waited = now - missingSince;
        const opener = step.opened && waited > 300 && TOUR_STEPS[index - 1].find();
        if (opener) return next(index - 1);
        if (waited > (beganRef.current ? MISSING_MS : FIRST_MISSING_MS)) return next(index + 1);
      }
      const target = covered(el) ? null : rectOf(el);
      const beside = rectOf(step.beside?.() ?? null);
      setAt((prev) => (same(prev.target, target) && same(prev.beside, beside) ? prev : { target, beside }));
      frame = requestAnimationFrame(look);
    };
    frame = requestAnimationFrame(look);
    // Capture: a control may stop its own click from going further. The step
    // moves on after the control has done its work.
    const onClick = (e: MouseEvent) => {
      const el = step.find();
      if (!step.until && el && e.target instanceof Node && el.contains(e.target)) setTimeout(() => next(index + 1));
    };
    document.addEventListener("click", onClick, true);
    return () => {
      over = true;
      cancelAnimationFrame(frame);
      document.removeEventListener("click", onClick, true);
    };
  }, [index, step, surface, userId, elsewhere, docTitle, held]);

  useEffect(() => {
    if (last && part === "document") lastRef.current?.();
  }, [last, part]);

  if (held) return null;
  const said = away ? comeBack(docTitle) : ((surface === "desktop" && step.desktop) || step);
  return (
    <TourPointer target={at.target} clear={at.beside} step={index + 1} total={TOUR_STEPS.length} title={said.title} onSkip={last ? undefined : skip}>
      {said.body}
    </TourPointer>
  );
}
