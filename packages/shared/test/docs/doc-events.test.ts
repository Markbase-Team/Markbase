import { describe, expect, it } from "vitest";
import {
  changedBlocks,
  confirmationActor,
  durationText,
  eventLine,
  eventsOfVersions,
  githubUrlOf,
  isCard,
  isWebhookSource,
  WEBHOOK_SOURCES,
  mentionOf,
  stepOf,
  timelineOf,
  versionActor,
  type DocEvent,
  type StoredDocEvent,
  type TimelineVersion,
} from "../../src/docs/doc-events";

const T = (iso: string) => Date.parse(iso);

const RUNBOOK_V1 = `---
type: runbook
service: api
---

# API 5xx runbook

1. Check the error-rate dashboard.
2. Roll back the last deploy if the spike started with it.
`;
const RUNBOOK_V2 = RUNBOOK_V1.replace(
  "2. Roll back the last deploy if the spike started with it.\n",
  "2. Roll back the last deploy if the spike started with it.\n3. If the spike is still there, check the retry budget in src/api/errors.ts.\n",
);
const RUNBOOK_V3 = RUNBOOK_V2.replace("service: api\n", "service: api\nreview_by: 2026-12-15\n");
const RUNBOOK_V4 = RUNBOOK_V3.replace(
  "2. Roll back the last deploy if the spike started with it.",
  "2. Roll back the last deploy if the spike started with it. Rollback takes 4 minutes.",
);

const versions: TimelineVersion[] = [
  { index: 0, at: T("2026-11-20T09:30:00Z"), author: "Jessie", content: RUNBOOK_V1 },
  { index: 1, at: T("2026-11-21T16:05:00Z"), author: "Sam", content: RUNBOOK_V2 },
  { index: 2, at: T("2026-11-22T11:58:00Z"), author: "Jessie", content: RUNBOOK_V3 },
  { index: 3, at: T("2026-11-23T02:58:00Z"), author: "Jessie", agents: ["claude"], content: RUNBOOK_V4 },
];

const pr: StoredDocEvent = {
  id: "e1",
  source: "github",
  kind: "pr.merged",
  external_id: "512",
  at: "2026-11-22T17:40:00Z",
  actor_name: "Sam",
  title: "retry budget per route",
  ref: "#512",
  url: "https://github.com/x/y/pull/512",
  fields: { files: ["src/api/errors.ts"], file: "src/api/errors.ts", step: 3 },
  link_reason: "covers",
  link_detail: "src/api/**",
};
const triggered: StoredDocEvent = {
  id: "e2",
  source: "grafana",
  kind: "incident.triggered",
  external_id: "530",
  at: "2026-11-23T02:14:00Z",
  actor_name: "Grafana OnCall",
  title: "API 5xx spike",
  ref: "INC-530",
  url: "https://grafana.example/a/530",
  fields: { service: "api", severity: "sev1", reader: "Jessie's Claude" },
  link_reason: "read_during",
  link_detail: "Jessie's Claude",
};
const resolved: StoredDocEvent = {
  ...triggered,
  id: "e3",
  kind: "incident.resolved",
  at: "2026-11-23T02:52:00Z",
  fields: { service: "api", duration_s: 38 * 60 },
  link_reason: "service",
  link_detail: "api",
};

describe("stepOf and mentionOf", () => {
  it("reads the step number of a numbered line, and nothing from other lines", () => {
    expect(stepOf("3. Check it")).toBe(3);
    expect(stepOf("  12) Check it")).toBe(12);
    expect(stepOf("- Check it")).toBeNull();
    expect(stepOf("3.Check")).toBeNull();
  });

  it("finds the first line naming a file, with its step", () => {
    expect(mentionOf(RUNBOOK_V2, "src/api/errors.ts")).toEqual({
      line: "3. If the spike is still there, check the retry budget in src/api/errors.ts.",
      step: 3,
    });
    expect(mentionOf("---\nx: src/a.ts\n---\n\nSee src/a.ts here.\n", "src/a.ts")).toEqual({ line: "See src/a.ts here.", step: null });
    expect(mentionOf(RUNBOOK_V2, "src/other.ts")).toBeNull();
    expect(mentionOf(RUNBOOK_V2, "")).toBeNull();
    expect(mentionOf("---\na: 1\n---\n", "a")).toBeNull();
  });
});

describe("durationText", () => {
  it("says seconds, minutes, hours", () => {
    expect(durationText(45)).toBe("45 s");
    expect(durationText(38 * 60)).toBe("38 min");
    expect(durationText(2 * 3600 + 5 * 60)).toBe("2 h 5 min");
    expect(durationText(7200)).toBe("2 h");
    expect(durationText(-3)).toBe("0 s");
  });
});

describe("actors", () => {
  it("names a person, an agent, and both", () => {
    expect(versionActor({ author: "Jessie" })).toEqual({ name: "Jessie", agent: false });
    expect(versionActor({})).toEqual({ name: "Someone", agent: false });
    expect(versionActor({ author: "Jessie", agents: ["claude"] })).toEqual({ name: "Jessie's Claude", agent: true });
    expect(versionActor({ agents: ["codex"] })).toEqual({ name: "Codex", agent: true });
    expect(versionActor({ author: "Jessie", agents: ["claude"], mixed: true })).toEqual({ name: "Jessie + Claude", agent: true });
    expect(versionActor({ agents: ["claude"], mixed: true })).toEqual({ name: "Someone + Claude", agent: true });
  });

  it("names a confirmation by the person, or the agent's label", () => {
    expect(confirmationActor({ by: "human:u1", name: "Sam" })).toEqual({ name: "Sam", agent: false });
    expect(confirmationActor({ by: "agent:claude", name: "claude" })).toEqual({ name: "Claude", agent: true });
  });
});

describe("eventsOfVersions", () => {
  it("turns the history into a creation, edits with their new text, and property changes", () => {
    const events = eventsOfVersions(versions);
    expect(events.map((e) => [e.kind, e.id])).toEqual([
      ["doc.created", "version:0"],
      ["doc.edited", "version:1"],
      ["property.set", "version:2:review_by"],
      ["doc.edited", "version:3"],
    ]);
    const added = events[1];
    expect(added.title).toBe("added");
    expect(added.fields).toEqual({
      text: "3. If the spike is still there, check the retry budget in src/api/errors.ts.",
      added: 1,
      removed: 0,
      version: 1,
      step: 3,
    });
    expect(events[2].fields).toEqual({ key: "review_by", value: "2026-12-15", version: 2 });
    const changed = events[3];
    expect(changed.title).toBe("changed");
    expect(changed.actor).toEqual({ name: "Jessie's Claude", agent: true });
    expect(changed.fields.step).toBe(2);
    expect(changed.fields.added).toBe(1);
    expect(changed.fields.removed).toBe(1);
  });

  it("gives a formatting-only edit no event, and a removed property a null value", () => {
    const events = eventsOfVersions([
      { index: 0, at: T("2026-11-20T09:30:00Z"), author: "Jessie", content: "---\nowner: Jessie\n---\n\nText **here**.\n" },
      { index: 1, at: T("2026-11-20T09:31:00Z"), author: "Jessie", content: "---\nowner: Jessie\n---\n\nText here.\n" },
      { index: 2, at: T("2026-11-20T09:32:00Z"), author: "Jessie", content: "Text here.\n" },
    ]);
    expect(events.map((e) => e.kind)).toEqual(["doc.created", "property.set"]);
    expect(events[1].fields).toEqual({ key: "owner", value: null, version: 2 });
  });

  it("reads the step from a removed line when nothing was added, and ignores blank lines", () => {
    const events = eventsOfVersions([
      { index: 0, at: T("2026-11-20T09:30:00Z"), author: "Jessie", content: "1. One\n2. Two\n\n3. Three\n" },
      { index: 1, at: T("2026-11-20T09:31:00Z"), author: "Jessie", content: "1. One\n\n3. Three\n" },
    ]);
    // Nothing came in its place, so what went is said.
    expect(events[1].fields).toEqual({ text: "", gone: "2. Two", added: 0, removed: 1, version: 1, step: 2 });
    expect(events[1].title).toBe("changed");
  });

  it("counts an emptied line, a bullet or a bare heading, as text gone, not as new text", () => {
    const events = eventsOfVersions([
      { index: 0, at: T("2026-11-20T09:30:00Z"), author: "Jessie", content: "- Email the testers.\n- [ ] Post it.\n> ## Notes\n- Keep\n" },
      { index: 1, at: T("2026-11-20T09:31:00Z"), author: "Jessie", content: "- \n- [ ]\n> ##\n- Keep\n" },
      { index: 2, at: T("2026-11-20T09:32:00Z"), author: "Jessie", content: "- Call them.\n- [ ]\n> ##\n- Keep\n" },
    ]);
    expect(events[1].fields).toMatchObject({ text: "", gone: "- Email the testers.\n- [ ] Post it.\n> ## Notes" });
    // New words in its place: the new text says it, and what went is not repeated.
    expect(events[2].fields.text).toBe("- Call them.");
    expect(events[2].fields.gone).toBeUndefined();
  });
});

describe("changedBlocks", () => {
  it("indexes the blocks and list items that are new or changed, skipping front matter", () => {
    expect(changedBlocks(RUNBOOK_V1, RUNBOOK_V1)).toEqual([]);
    // Units: heading, step 1, step 2, (step 3). Only the new step.
    expect(changedBlocks(RUNBOOK_V1, RUNBOOK_V2)).toEqual([3]);
    expect(changedBlocks(RUNBOOK_V3, RUNBOOK_V4)).toEqual([2]);
    expect(changedBlocks("# A\n\nold\n", "# A\n\nnew\n\nmore\n")).toEqual([1, 2]);
    expect(changedBlocks("# A\n\nold\n\nkept\n", "# A\n\nkept\n")).toEqual([]);
    expect(changedBlocks("- a\n- b\n", "- a\n- c\n\n- [ ] d\n")).toEqual([1, 2]);
  });
});

describe("timelineOf", () => {
  const confirmations = [{ id: "c1", by: "human:u2", name: "Sam", at: "2026-11-22T12:10:00Z", version: 2 }];

  it("orders everything by time, and counts what changed since the last check", () => {
    const t = timelineOf({ versions, confirmations, external: [pr, triggered, resolved], markdown: RUNBOOK_V4 });
    expect(t.events.map((e) => e.kind)).toEqual([
      "doc.created",
      "doc.edited",
      "property.set",
      "doc.confirmed",
      "pr.merged",
      "incident.triggered",
      "incident.resolved",
      "doc.edited",
    ]);
    expect(t.last_check).toEqual({ id: "c1", by: "human:u2", name: "Sam", at: "2026-11-22T12:10:00Z", version: 2 });
    // The PR and Claude's edit; the incident is context, not a change.
    expect(t.changes_since).toBe(2);
    // Version 2 is the baseline: step 2 changed since.
    expect(t.changed_blocks).toEqual([2]);
  });

  it("lists only the newest versions when told they are a window, and counts a check older than them as given", () => {
    // Versions 1 to 3, with 1 only the text before the window: no event of its own, no creation.
    const t = timelineOf({
      versions: versions.slice(1),
      anchored: true,
      older: 2,
      confirmations: [{ id: "c0", by: "human:u2", name: "Sam", at: "2026-11-20T10:00:00Z", version: 0 }],
      external: [pr],
      markdown: RUNBOOK_V4,
      checkText: RUNBOOK_V1,
      versionChangesSinceCheck: 5,
    });
    expect(t.events.map((e) => e.id)).toEqual(["confirmation:c0", "version:2:review_by", "github:e1", "version:3"]);
    expect(t.older).toBe(2);
    // The versions' own 5, and the PR by time.
    expect(t.changes_since).toBe(6);
    // Changed since version 0's text, which only checkText had.
    expect(t.changed_blocks).toEqual([2, 3]);
    expect(eventsOfVersions(versions.slice(1), true).some((e) => e.kind === "doc.created")).toBe(false);
  });

  it("has no check and nothing changed since when nobody ever confirmed", () => {
    const t = timelineOf({ versions, confirmations: [], external: [], markdown: RUNBOOK_V4 });
    expect(t.last_check).toBeNull();
    expect(t.changes_since).toBe(0);
    expect(t.changed_blocks).toEqual([]);
  });

  it("carries a stored event's title, ref, url and link through", () => {
    const t = timelineOf({ versions: [], confirmations: [], external: [pr], markdown: "" });
    expect(t.events[0]).toMatchObject({
      id: "github:e1",
      ref: "#512",
      title: "retry budget per route",
      url: "https://github.com/x/y/pull/512",
      actor: { name: "Sam", agent: false },
      link: { reason: "covers", detail: "src/api/**" },
    });
    const bare = timelineOf({ versions: [], confirmations: [], external: [{ ...pr, title: null, ref: null, link_detail: null }], markdown: "" });
    expect(bare.events[0]).not.toHaveProperty("title");
    expect(bare.events[0]).not.toHaveProperty("ref");
    expect(bare.events[0].link).toEqual({ reason: "covers" });
  });

  it("links a code event that came without a URL through the vault's repository, and leaves a URL it has alone", () => {
    const commit: StoredDocEvent = { ...pr, id: "e3", kind: "commit.pushed", external_id: "f00ba4e5f6a7b8c9", ref: "f00ba4e", url: null };
    const t = timelineOf({ versions: [], confirmations: [], external: [{ ...pr, url: null }, commit, pr, { ...triggered, url: null }], markdown: "", repository: "acme/api" });
    // Same instant, so in id order: e1 (no URL), e1 (its own URL), e3, the incident.
    expect(t.events.map((e) => e.url)).toEqual([
      "https://github.com/acme/api/pull/512",
      "https://github.com/x/y/pull/512",
      "https://github.com/acme/api/commit/f00ba4e5f6a7b8c9",
      null,
    ]);
    expect(timelineOf({ versions: [], confirmations: [], external: [{ ...pr, url: null }], markdown: "" }).events[0].url).toBeNull();
    expect(githubUrlOf("acme/api", { source: "grafana", kind: "incident.resolved", external_id: "I1" })).toBeNull();
    expect(githubUrlOf(null, pr)).toBeNull();
    // Only a PR or a commit has a page; nothing else GitHub might send does.
    expect(githubUrlOf("acme/api", { source: "github", kind: "incident.triggered", external_id: "x" })).toBeNull();
  });

  it("knows which sources are tools a webhook takes events from", () => {
    expect(WEBHOOK_SOURCES).toEqual(["github", "grafana"]);
    expect(isWebhookSource("github")).toBe(true);
    expect(isWebhookSource("grafana")).toBe(true);
    expect(isWebhookSource("markbase")).toBe(false);
    expect(isWebhookSource(null)).toBe(false);
    expect(isWebhookSource(undefined)).toBe(false);
  });

  it("keeps a stable order for events at the same instant", () => {
    const same = { ...pr, id: "e9", at: triggered.at };
    const t = timelineOf({ versions: [], confirmations: [], external: [triggered, same], markdown: "" });
    expect(t.events.map((e) => e.id)).toEqual(["github:e9", "grafana:e2"]);
  });
});

describe("eventLine", () => {
  const t = timelineOf({ versions, confirmations: [{ id: "c1", by: "human:u2", name: "Sam", at: "2026-11-22T12:10:00Z", version: 2 }], external: [pr, triggered, resolved], markdown: RUNBOOK_V4 });
  const by = (kind: string): DocEvent => t.events.find((e) => e.kind === kind)!;

  it("fills each kind's fixed words from its fields", () => {
    expect(eventLine(by("doc.created"))).toEqual({ who: "Jessie", verb: "created the document", chip: null, rest: "" });
    expect(eventLine(by("doc.confirmed"))).toEqual({ who: "Sam", verb: "checked it", chip: null, rest: "" });
    expect(eventLine(by("property.set"))).toEqual({ who: "Jessie", verb: "set", chip: null, rest: " review_by to 2026-12-15" });
    expect(eventLine(by("pr.merged"))).toEqual({
      who: "Sam",
      verb: "merged",
      chip: { text: "#512 retry budget per route", url: "https://github.com/x/y/pull/512" },
      rest: ", which changed src/api/errors.ts, named in step 3",
    });
    expect(eventLine(by("incident.triggered"))).toEqual({
      who: null,
      verb: "triggered",
      chip: { text: "INC-530", url: "https://grafana.example/a/530" },
      rest: ", sev1, API 5xx spike. Jessie's Claude read this",
    });
    expect(eventLine(by("incident.resolved"))).toEqual({ who: null, verb: "resolved", chip: { text: "INC-530", url: "https://grafana.example/a/530" }, rest: " after 38 min" });
  });

  it("words an edit by its step, and a card is an edit", () => {
    const edits = t.events.filter((e) => e.kind === "doc.edited");
    expect(eventLine(edits[0])).toEqual({ who: "Sam", verb: "added step 3", chip: null, rest: "" });
    expect(eventLine(edits[1])).toEqual({ who: "Jessie's Claude", verb: "changed step 2", chip: null, rest: "" });
    expect(isCard(edits[0])).toBe(true);
    expect(isCard(by("pr.merged"))).toBe(false);
    const prose = eventsOfVersions([
      { index: 0, at: 1, author: "J", content: "a\n" },
      { index: 1, at: 2, author: "J", content: "b\n" },
    ])[1];
    expect(eventLine(prose).verb).toBe("edited the text");
  });

  it("words the other shapes: a commit, an unnamed incident, a removed property, a list value", () => {
    const commit: DocEvent = { ...by("pr.merged"), kind: "commit.pushed", ref: "a1b2c3d", title: "fix retries", url: null, fields: {} };
    expect(eventLine(commit)).toEqual({ who: "Sam", verb: "pushed", chip: { text: "a1b2c3d fix retries", url: null }, rest: "" });
    const bare: DocEvent = { ...by("incident.triggered"), fields: {}, title: undefined, ref: undefined, url: undefined, link: { reason: "service" } };
    expect(eventLine(bare)).toEqual({ who: null, verb: "triggered", chip: { text: "incident", url: null }, rest: "" });
    const open: DocEvent = { ...by("incident.resolved"), fields: {}, ref: undefined, url: null };
    expect(eventLine(open)).toEqual({ who: null, verb: "resolved", chip: { text: "incident", url: null }, rest: "" });
    const removed: DocEvent = { ...by("property.set"), fields: { key: "owner", value: null } };
    expect(eventLine(removed)).toEqual({ who: "Jessie", verb: "removed", chip: null, rest: " owner" });
    const list: DocEvent = { ...by("property.set"), fields: { key: "covers", value: ["src/a/**", "src/b/**"] } };
    expect(eventLine(list).rest).toBe(" covers to src/a/**, src/b/**");
    const obj: DocEvent = { ...by("property.set"), fields: { key: "meta", value: { a: 1 } } };
    expect(eventLine(obj).rest).toBe(' meta to {"a":1}');
    const bool: DocEvent = { ...by("property.set"), fields: { key: "done", value: true } };
    expect(eventLine(bool).rest).toBe(" done to true");
    const nokey: DocEvent = { ...by("property.set"), fields: { value: 1 } };
    expect(eventLine(nokey).rest).toBe("  to 1");
    const noval: DocEvent = { ...by("property.set"), fields: {} };
    expect(eventLine(noval).verb).toBe("removed");
    const withNull: DocEvent = { ...by("property.set"), fields: { key: "tags", value: ["a", null] } };
    expect(eventLine(withNull).rest).toBe(" tags to a, ");
    const fileOnly: DocEvent = { ...by("pr.merged"), url: undefined, fields: { file: "src/x.ts" } };
    expect(eventLine(fileOnly)).toEqual({ who: "Sam", verb: "merged", chip: { text: "#512 retry budget per route", url: null }, rest: ", which changed src/x.ts" });
    const untitled: DocEvent = { ...t.events.find((e) => e.kind === "doc.edited")!, title: undefined };
    expect(eventLine(untitled).verb).toBe("changed step 3");
  });
});
