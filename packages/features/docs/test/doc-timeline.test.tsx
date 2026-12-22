// @vitest-environment jsdom
import "./ui/setup";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { DocEvent, Timeline } from "@markbase/shared/docs";
import { DocTimeline, whenText } from "../src/ui/doc-timeline";

// The Timeline panel as a person sees it: lines and cards in order, the lime
// mark on what came after the last check, and the one-line bar with Confirm.

/** A local time as ISO, so "today" and "yesterday" mean the test machine's day. */
const at = (y: number, m: number, d: number, h = 0, mi = 0) => new Date(y, m - 1, d, h, mi).toISOString();
const NOW = new Date(2026, 10, 30, 10, 0);
const text = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const ev = (over: Partial<DocEvent> & { kind: DocEvent["kind"]; at: string }): DocEvent => ({
  id: `${over.kind}:${over.at}`,
  source: "markbase",
  actor: { name: "Jessie", agent: false },
  fields: {},
  link: { reason: "self" },
  ...over,
});

const events: DocEvent[] = [
  ev({ kind: "doc.created", at: at(2026, 11, 20, 9, 30) }),
  ev({ kind: "property.set", at: at(2026, 11, 22, 11, 58), fields: { key: "review_by", value: "2026-12-15" } }),
  ev({ kind: "doc.confirmed", at: at(2026, 11, 22, 12, 10), actor: { name: "Sam", agent: false } }),
  ev({ kind: "doc.edited", at: at(2026, 11, 29, 16, 5), actor: { name: "Sam", agent: false }, title: "added", fields: { text: "3. Check the retry budget.", step: 3, added: 1, removed: 0 } }),
  ev({ kind: "pr.merged", at: at(2026, 11, 29, 17, 40), source: "github", actor: { name: "Sam", agent: false }, ref: "#512", title: "retry budget", url: "https://github.com/x/y/pull/512", fields: { file: "src/api/errors.ts", step: 3 }, link: { reason: "covers" } }),
  ev({ kind: "incident.triggered", at: at(2026, 11, 30, 2, 14), source: "grafana", actor: { name: "Grafana OnCall", agent: false }, ref: "INC-530", title: "API 5xx", fields: { severity: "sev1", reader: "Jessie's Claude" }, link: { reason: "service" } }),
  ev({ kind: "doc.edited", at: at(2026, 11, 30, 2, 58), actor: { name: "Jessie's Claude", agent: true }, title: "changed", fields: { text: "2. Roll back. Rollback takes 4 minutes.", step: 2, added: 1, removed: 1 } }),
  ev({ kind: "incident.resolved", at: at(2026, 11, 30, 2, 52), source: "grafana", actor: { name: "Grafana OnCall", agent: false }, ref: "INC-530", fields: { duration_s: 38 * 60 }, link: { reason: "service" } }),
];

const timeline = (over: Partial<Timeline> = {}): Timeline => ({
  events,
  last_check: { id: "c1", by: "human:u2", name: "Sam", at: at(2026, 11, 22, 12, 10), version: 1 },
  changes_since: 2,
  changed_blocks: [1],
  ...over,
});

function draw(t: Timeline | null, over: Partial<Parameters<typeof DocTimeline>[0]> = {}) {
  const onConfirm = vi.fn();
  const r = render(<DocTimeline timeline={t} loading={false} editable onConfirm={onConfirm} confirming={false} error={null} now={NOW} {...over} />);
  return { ...r, onConfirm };
}

describe("whenText", () => {
  it("says today, yesterday, or the date", () => {
    expect(whenText(at(2026, 11, 30, 2, 58), NOW)).toBe("Today 02:58");
    expect(whenText(at(2026, 11, 29, 17, 40), NOW)).toBe("Yesterday 17:40");
    expect(whenText(at(2026, 11, 22, 12, 10), NOW)).toBe("Nov 22");
    expect(whenText(at(2025, 11, 22, 12, 10), NOW)).toBe("Nov 22, 2025");
    expect(whenText("nope", NOW)).toBe("nope");
  });
});

describe("DocTimeline", () => {
  it("draws every entry in order, lines for the small things and cards for edits", () => {
    draw(timeline());
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(8);
    expect(text(items[0])).toContain("Jessie created the document");
    expect(text(items[1])).toContain("Jessie set review_by to 2026-12-15");
    expect(text(items[2])).toContain("Sam checked it");
    expect(text(items[3])).toContain("Sam");
    expect(text(items[3])).toContain("added step 3");
    expect(text(items[3])).toContain("3. Check the retry budget.");
    expect(text(items[4])).toContain("Sam merged #512 retry budget, which changed src/api/errors.ts, named in step 3");
    expect(within(items[4]).getByRole("link", { name: "#512 retry budget" }).getAttribute("href")).toBe("https://github.com/x/y/pull/512");
    expect(text(items[5])).toContain("INC-530 triggered, sev1, API 5xx. Jessie's Claude read this");
    expect(text(items[6])).toContain("Jessie's Claude");
    expect(text(items[6])).toContain("changed step 2");
    expect(text(items[7])).toContain("INC-530 resolved after 38 min");
  });

  it("marks the cards after the last check, and not the ones before", () => {
    draw(timeline());
    const cards = screen.getAllByRole("listitem").filter((li) => li.querySelector(".rounded-\\[10px\\]"));
    expect(cards).toHaveLength(2);
    for (const card of cards) expect(card.querySelector(".rounded-\\[10px\\]")!.className).toContain("border-l-[#c7e600]");
    draw(timeline({ last_check: { id: "c1", by: "human:u2", name: "Sam", at: at(2026, 12, 1), version: 3 } }));
    const later = screen.getAllByRole("listitem").filter((li) => li.querySelector(".rounded-\\[10px\\]"));
    expect(later[2].querySelector(".rounded-\\[10px\\]")!.className).not.toContain("border-l-[#c7e600]");
  });

  it("says who checked it, how much changed since, and offers Confirm to an editor", () => {
    const { onConfirm } = draw(timeline());
    const bar = screen.getByTestId("confirm-bar");
    expect(text(bar)).toContain("Sam checked this Nov 22.");
    expect(text(bar)).toContain("2 changes since, highlighted in the document.");
    fireEvent.click(within(bar).getByRole("button", { name: /Confirm/ }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("has no button once nothing changed since the check, and none for a reader", () => {
    draw(timeline({ changes_since: 0 }));
    const bar = screen.getByTestId("confirm-bar");
    expect(text(bar)).toContain("Nothing changed since.");
    expect(within(bar).queryByRole("button")).toBeNull();
    draw(timeline(), { editable: false });
    expect(within(screen.getAllByTestId("confirm-bar")[1]).queryByRole("button")).toBeNull();
  });

  it("asks for a first check, words one change in the singular, and says today", () => {
    draw(timeline({ last_check: null, changes_since: 0 }));
    expect(text(screen.getByTestId("confirm-bar"))).toContain("Nobody has checked this yet.");
    expect(text(screen.getByTestId("confirm-bar"))).toContain("Confirm it once you have read it.");
    draw(timeline({ last_check: { id: "c1", by: "human:u2", name: "Sam", at: at(2026, 11, 30, 9, 0), version: 1 }, changes_since: 1 }));
    const bar = screen.getAllByTestId("confirm-bar")[1];
    expect(text(bar)).toMatch(/Sam checked this today at \d\d:\d\d\./);
    expect(text(bar)).toContain("1 change since");
  });

  it("shows the confirming state and an error", () => {
    draw(timeline(), { confirming: true, error: "Couldn't reach Markbase to confirm the document." });
    expect((screen.getByRole("button", { name: /Confirming…/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Couldn't reach Markbase to confirm the document.")).not.toBeNull();
  });

  it("keeps a long history behind one click", () => {
    const many = Array.from({ length: 15 }, (_, i) => ev({ kind: "property.set", at: at(2026, 11, i + 1), fields: { key: "n", value: i } }));
    draw(timeline({ events: many, last_check: null, changes_since: 0 }));
    expect(screen.getAllByRole("listitem")).toHaveLength(12);
    fireEvent.click(screen.getByRole("button", { name: "Show 3 earlier changes" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(15);
    draw(timeline({ events: many.slice(0, 13), last_check: null, changes_since: 0 }));
    expect(screen.getByRole("button", { name: "Show 1 earlier change" })).not.toBeNull();
  });

  it("asks for older edits once every listed one is shown", () => {
    const onOlder = vi.fn();
    const many = Array.from({ length: 13 }, (_, i) => ev({ kind: "property.set", at: at(2026, 11, i + 1), fields: { key: "n", value: i } }));
    draw(timeline({ events: many, last_check: null, changes_since: 0, older: 40 }), { onOlder });
    expect(screen.queryByRole("button", { name: "Show older edits" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show 1 earlier change" }));
    fireEvent.click(screen.getByRole("button", { name: "Show older edits" }));
    expect(onOlder).toHaveBeenCalledTimes(1);
    cleanup();
    draw(timeline({ older: 40 }), { onOlder, loadingOlder: true });
    expect((screen.getByRole("button", { name: "Loading older edits…" }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    draw(timeline({ older: 40 }));
    expect(screen.queryByRole("button", { name: "Show older edits" })).toBeNull();
  });

  it("says when there is nothing, and while loading", () => {
    draw(timeline({ events: [], last_check: null, changes_since: 0 }));
    expect(screen.getByText("Nothing has happened to this document yet.")).not.toBeNull();
    draw(null, { loading: true });
    expect(screen.getByText("Loading the timeline…")).not.toBeNull();
    draw(null);
    expect(screen.getByText("No timeline yet.")).not.toBeNull();
  });

  it("marks an agent, a person, a check, a merge and an incident each its own way, and an edit that only removed", () => {
    draw(timeline({ events: [...events, ev({ kind: "doc.edited", at: at(2026, 11, 30, 3, 0), actor: { name: "Jessie's Claude", agent: true }, title: "changed", fields: { text: "", added: 0, removed: 1 } }), ev({ kind: "commit.pushed", at: at(2026, 11, 30, 3, 1), source: "github", ref: "a1b2c3d", title: "fix", url: null, fields: {}, link: { reason: "covers" } })] }));
    const items = screen.getAllByRole("listitem");
    expect(text(items[8])).toContain("Empty lines removed.");
    expect(text(items[9])).toContain("Jessie pushed a1b2c3d fix");
    expect(text(items[0].querySelector("span"))).toContain("J");
    expect(items[6].querySelector("svg")).not.toBeNull();
  });

  it("opens a change's version from its card, and closes it from the same card; a card with no version stays still", () => {
    const withVersions = timeline({
      events: [
        ev({ kind: "doc.edited", at: at(2026, 11, 29, 16, 5), title: "added", fields: { text: "One.", version: 1 } }),
        ev({ kind: "doc.edited", at: at(2026, 11, 29, 17, 5), title: "changed", fields: { text: "Two." } }),
      ],
    });
    const onOpenVersion = vi.fn();
    const { rerender } = draw(withVersions, { onOpenVersion });
    const card = screen.getByRole("button", { name: /One\./ });
    expect(card.getAttribute("aria-pressed")).toBe("false");
    expect(card.title).toBe("Open this version");
    // The card with no version is not a button.
    expect(screen.queryByRole("button", { name: /Two\./ })).toBeNull();
    fireEvent.click(card);
    expect(onOpenVersion).toHaveBeenLastCalledWith(1);
    rerender(<DocTimeline timeline={withVersions} loading={false} editable onConfirm={() => {}} confirming={false} error={null} now={NOW} openVersion={1} onOpenVersion={onOpenVersion} />);
    const open = screen.getByRole("button", { name: /One\./ });
    expect(open.getAttribute("aria-pressed")).toBe("true");
    expect(open.title).toBe("Back to the document");
    fireEvent.click(open);
    expect(onOpenVersion).toHaveBeenLastCalledWith(null);
  });

  it("leaves the cards still without a way to open them, and the checks out where there are none", () => {
    draw(timeline({ events: [ev({ kind: "doc.edited", at: at(2026, 11, 29, 16, 5), title: "added", fields: { text: "One.", version: 1 } })] }), { checks: false });
    expect(screen.queryByRole("button", { name: /One\./ })).toBeNull();
    expect(screen.queryByTestId("confirm-bar")).toBeNull();
  });

  it("strikes through the lines an edit took out when nothing came in their place", () => {
    draw(timeline({ events: [ev({ kind: "doc.edited", at: at(2026, 11, 29, 16, 5), title: "changed", fields: { text: "", gone: "- Email the testers.", removed: 1 } })] }));
    const del = screen.getByText("- Email the testers.");
    expect(del.tagName).toBe("DEL");
    expect(screen.queryByText("Empty lines removed.")).toBeNull();
  });

  it("has a track changes switch for an editor, and none without one", () => {
    const onTracking = vi.fn();
    const { rerender } = draw(timeline(), { tracking: true, onTracking });
    const sw = screen.getByTestId("tracking-switch");
    expect(text(sw)).toBe("Track changes on");
    fireEvent.click(sw);
    expect(onTracking).toHaveBeenLastCalledWith(false);
    rerender(<DocTimeline timeline={timeline()} loading={false} editable onConfirm={vi.fn()} confirming={false} error={null} now={NOW} tracking={false} onTracking={onTracking} />);
    expect(text(screen.getByTestId("tracking-switch"))).toBe("Track changes off");
    fireEvent.click(screen.getByTestId("tracking-switch"));
    expect(onTracking).toHaveBeenLastCalledWith(true);
    // Null (not an editor), or nothing to call: no switch.
    rerender(<DocTimeline timeline={timeline()} loading={false} editable onConfirm={vi.fn()} confirming={false} error={null} now={NOW} tracking={null} onTracking={onTracking} />);
    expect(screen.queryByTestId("tracking-switch")).toBeNull();
    rerender(<DocTimeline timeline={timeline()} loading={false} editable onConfirm={vi.fn()} confirming={false} error={null} now={NOW} tracking />);
    expect(screen.queryByTestId("tracking-switch")).toBeNull();
  });
});
