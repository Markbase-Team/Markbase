import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { github, grafana, isWebhookSource, prNumberOf, WEBHOOK_ADAPTERS, WEBHOOK_SOURCES } from "../src/server/webhook-sources";

// What each tool's delivery becomes: the events in it, in one shape, with
// the tool's own times; and how a delivery proves it is the tool's.

const SECRET = "mbw_test-secret";

function signed(body: string, secret = SECRET, event = "push"): Headers {
  return new Headers({ "x-github-event": event, "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}` });
}

const commit = (over: Record<string, unknown> = {}) => ({
  id: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
  message: "feat(api): retry budget per route (#512)",
  timestamp: "2026-11-29T17:40:00-08:00",
  url: "https://github.com/x/y/commit/a1b2c3d",
  author: { name: "Sam Lee", username: "sam" },
  added: ["src/api/budget.ts"],
  modified: ["src/api/errors.ts", "src/api/budget.ts"],
  removed: [],
  ...over,
});

const push = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    ref: "refs/heads/main",
    repository: { html_url: "https://github.com/x/y", default_branch: "main" },
    pusher: { name: "sam" },
    head_commit: commit(),
    commits: [commit()],
    compare: "https://github.com/x/y/compare/aaa...bbb",
    ...over,
  });

describe("the sources", () => {
  it("names the two, and nothing else", () => {
    expect(WEBHOOK_SOURCES).toEqual(["github", "grafana"]);
    expect(isWebhookSource("github")).toBe(true);
    expect(isWebhookSource("jira")).toBe(false);
    expect(isWebhookSource(null)).toBe(false);
    expect(Object.keys(WEBHOOK_ADAPTERS)).toEqual(["github", "grafana"]);
    expect(github.howToAuthenticate).toContain("secret");
    expect(grafana.howToAuthenticate).toContain("Bearer");
  });
});

describe("GitHub", () => {
  it("accepts a delivery signed with the secret and refuses any other", () => {
    const body = push();
    expect(github.authenticate(signed(body), body, SECRET)).toBe(true);
    expect(github.authenticate(signed(body, "other"), body, SECRET)).toBe(false);
    expect(github.authenticate(new Headers(), body, SECRET)).toBe(false);
    expect(github.authenticate(signed(body), body + " ", SECRET)).toBe(false);
  });

  it("reads a PR's number from a merge commit or a squash", () => {
    expect(prNumberOf("Merge pull request #512 from x/y")).toBe(512);
    expect(prNumberOf("feat: thing (#77)\n\nbody")).toBe(77);
    expect(prNumberOf("feat: thing")).toBeNull();
    expect(prNumberOf("title (#9)\nnot first line (#10)")).toBe(9);
    expect(prNumberOf("mentions (#9) in the middle")).toBeNull();
  });

  it("turns a push that merged a PR into one pr.merged event with every changed file", () => {
    const parsed = github.parse(signed(push()), push());
    expect(parsed).toEqual({
      events: [
        {
          kind: "pr.merged",
          externalId: "512",
          at: "2026-11-30T01:40:00.000Z",
          actorName: "sam",
          title: "feat(api): retry budget per route",
          ref: "#512",
          url: "https://github.com/x/y/pull/512",
          fields: {},
          files: ["src/api/budget.ts", "src/api/errors.ts"],
          service: null,
        },
      ],
    });
  });

  it("turns any other push into one commit.pushed per commit", () => {
    const c1 = commit({ id: "1111111aaaaaaa", message: "fix: retries\n\nmore", author: { name: "Sam Lee" }, added: [], modified: ["src/api/errors.ts"] });
    const c2 = commit({ id: "2222222bbbbbbb", message: "docs: note", author: {}, added: ["README.md"], modified: [], removed: ["OLD.md"] });
    const body = push({ head_commit: c1, commits: [c1, c2] });
    const parsed = github.parse(signed(body), body);
    expect(parsed).toEqual({
      events: [
        { kind: "commit.pushed", externalId: "1111111aaaaaaa", at: "2026-11-30T01:40:00.000Z", actorName: "Sam Lee", title: "fix: retries", ref: "1111111", url: "https://github.com/x/y/commit/a1b2c3d", fields: {}, files: ["src/api/errors.ts"], service: null },
        { kind: "commit.pushed", externalId: "2222222bbbbbbb", at: "2026-11-30T01:40:00.000Z", actorName: "sam", title: "docs: note", ref: "2222222", url: "https://github.com/x/y/commit/a1b2c3d", fields: {}, files: ["README.md", "OLD.md"], service: null },
      ],
    });
  });

  it("ignores what is not a push to the default branch, and says so", () => {
    expect(github.parse(signed(push(), SECRET, "ping"), push())).toEqual({ ignored: "GitHub event ping; only push is read" });
    expect(github.parse(new Headers(), push())).toEqual({ ignored: "GitHub event (none); only push is read" });
    const branch = push({ ref: "refs/heads/feature" });
    expect(github.parse(signed(branch), branch)).toEqual({ ignored: "a push to refs/heads/feature, not main" });
    const noDefault = push({ repository: { html_url: "https://github.com/x/y" } });
    expect(github.parse(signed(noDefault), noDefault)).toMatchObject({ events: [{ url: "https://github.com/x/y/pull/512" }] });
    const empty = push({ commits: [], head_commit: null });
    expect(github.parse(signed(empty), empty)).toEqual({ ignored: "a push with no commits" });
    const noIds = push({ head_commit: commit({ message: "plain", id: undefined }), commits: [commit({ message: "plain", id: undefined })] });
    expect(github.parse(signed(noIds), noIds)).toEqual({ ignored: "a push whose commits have no id or time" });
    const noRepo = push({ repository: undefined });
    expect(github.parse(signed(noRepo), noRepo)).toMatchObject({ events: [{ url: null }] });
  });

  it("refuses a body that is not a JSON object or a head commit without a time", () => {
    expect(github.parse(signed("[]"), "[]")).toEqual({ error: "The body isn't a JSON object." });
    expect(github.parse(signed("nope"), "nope")).toEqual({ error: "The body isn't a JSON object." });
    const noTime = push({ head_commit: commit({ timestamp: "yesterday" }) });
    expect(github.parse(signed(noTime), noTime)).toEqual({ error: "The head commit has no timestamp." });
    const odd = push({ commits: ["x", commit()], pusher: null });
    expect(github.parse(signed(odd), odd)).toMatchObject({ events: [{ actorName: "sam" }] });
    const notList = push({ commits: "nope" });
    expect(github.parse(signed(notList), notList)).toEqual({ ignored: "a push with no commits" });
    const mute = push({ head_commit: commit({ message: undefined }), commits: [commit({ message: undefined })] });
    expect(github.parse(signed(mute), mute)).toMatchObject({ events: [{ kind: "commit.pushed", title: "" }] });
  });
});

describe("Grafana OnCall", () => {
  const delivery = (over: Record<string, unknown> = {}) =>
    JSON.stringify({
      event: { type: "resolve", time: "2026-11-30T02:52:00Z" },
      user: { id: "U1", username: "sam", name: "Sam Lee" },
      alert_group: {
        id: "I5HXK5V2",
        title: "API 5xx spike",
        created_at: "2026-11-30T02:14:00Z",
        resolved_at: "2026-11-30T02:52:00Z",
        permalink: "https://g.example/alert-groups/I5HXK5V2",
        labels: { severity: "sev1" },
        state: "resolved",
      },
      alert_payload: { labels: { service: "api", severity: "sev2" } },
      integration: { id: "C1", name: "Alertmanager api" },
      ...over,
    });
  const H = (auth?: string) => new Headers(auth ? { authorization: auth } : {});

  it("accepts the secret as a bearer token and nothing else", () => {
    expect(grafana.authenticate(H(`Bearer ${SECRET}`), "", SECRET)).toBe(true);
    expect(grafana.authenticate(H(`Bearer other`), "", SECRET)).toBe(false);
    expect(grafana.authenticate(H(), "", SECRET)).toBe(false);
    expect(grafana.authenticate(H(SECRET), "", SECRET)).toBe(false);
  });

  it("reads a resolution: who, when, how long it was open, the service and severity", () => {
    expect(grafana.parse(H(), delivery())).toEqual({
      events: [
        {
          kind: "incident.resolved",
          externalId: "I5HXK5V2",
          at: "2026-11-30T02:52:00.000Z",
          actorName: "sam",
          title: "API 5xx spike",
          ref: "I5HXK5V2",
          url: "https://g.example/alert-groups/I5HXK5V2",
          fields: { service: "api", severity: "sev1", duration_s: 38 * 60 },
          files: [],
          service: "api",
        },
      ],
    });
  });

  it("reads a new alert group, under any of the names the event comes with", () => {
    for (const type of ["alert group created", "Alert_Group_Created", "escalation", "triggered"]) {
      const parsed = grafana.parse(H(), delivery({ event: { type }, user: null }));
      expect(parsed, type).toMatchObject({ events: [{ kind: "incident.triggered", at: "2026-11-30T02:14:00.000Z", actorName: "Grafana OnCall", fields: { service: "api", severity: "sev1" } }] });
      expect("events" in parsed ? parsed.events[0].fields : {}).not.toHaveProperty("duration_s");
    }
  });

  it("falls back for what the payload leaves out", () => {
    // No labels anywhere: the integration names the service; no user: the tool resolved it.
    const bare = delivery({ alert_group: { id: "X", created_at: "2026-11-30T02:14:00Z" }, alert_payload: { severity: "p1" }, user: {} });
    expect(grafana.parse(H(), bare)).toEqual({
      events: [
        { kind: "incident.resolved", externalId: "X", at: "2026-11-30T02:52:00.000Z", actorName: "Grafana OnCall", title: null, ref: "X", url: null, fields: { service: "Alertmanager api", severity: "p1", duration_s: 38 * 60 }, files: [], service: "Alertmanager api" },
      ],
    });
    // No created_at: no duration. A numeric id, and the id at the top level.
    const noStart = delivery({ alert_group: { id: 7 }, integration: null, alert_payload: null });
    expect(grafana.parse(H(), noStart)).toMatchObject({ events: [{ externalId: "7", fields: {}, service: null }] });
    const topId = delivery({ alert_group: {}, alert_group_id: "G9" });
    expect(grafana.parse(H(), topId)).toMatchObject({ events: [{ externalId: "G9" }] });
    // A triggered event with no created_at uses the event's own time.
    const eventTime = delivery({ event: { type: "created", time: "2026-11-30T02:15:00Z" }, alert_group: { id: "T" } });
    expect(grafana.parse(H(), eventTime)).toMatchObject({ events: [{ kind: "incident.triggered", at: "2026-11-30T02:15:00.000Z" }] });
  });

  it("ignores other events, and refuses a delivery it cannot read", () => {
    expect(grafana.parse(H(), delivery({ event: { type: "acknowledge" } }))).toEqual({ ignored: "Grafana event acknowledge; only alert group created and resolved are read" });
    expect(grafana.parse(H(), delivery({ event: {} }))).toEqual({ ignored: "Grafana event (none); only alert group created and resolved are read" });
    expect(grafana.parse(H(), "nope")).toEqual({ error: "The body isn't a JSON object." });
    expect(grafana.parse(H(), delivery({ alert_group: {}, alert_group_id: null }))).toEqual({ error: "The payload names no alert group." });
    expect(grafana.parse(H(), delivery({ event: { type: "resolve" }, alert_group: { id: "Z" } }))).toEqual({ error: "The alert group has no time." });
  });
});
