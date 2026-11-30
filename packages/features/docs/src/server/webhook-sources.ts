import { createHmac, timingSafeEqual } from "node:crypto";
import type { DocEventFields, DocEventKind } from "@markbase/shared/docs";

// The tools a vault can take events from, each as an adapter: how a delivery
// proves it is the tool's (the vault's webhook secret, carried the way that
// tool carries one), and what events a delivery holds, in one shape. Nothing
// here touches the database or decides which documents an event is about;
// that is resolve-events.ts.
//
// Only the tool's own timestamps are used (a PR's commit time, an alert
// group's created_at and resolved_at), never the time the delivery arrived.

export const WEBHOOK_SOURCES = ["github", "grafana"] as const;
export type WebhookSource = (typeof WEBHOOK_SOURCES)[number];

export function isWebhookSource(value: string | null | undefined): value is WebhookSource {
  return (WEBHOOK_SOURCES as readonly string[]).includes(value ?? "");
}

/** An event as a delivery describes it, before it is linked to any document. */
export interface IncomingEvent {
  kind: Extract<DocEventKind, "pr.merged" | "commit.pushed" | "incident.triggered" | "incident.resolved">;
  /** The tool's own id for the thing: a PR number, a commit sha, an alert group id. */
  externalId: string;
  /** ISO 8601, the tool's time. */
  at: string;
  actorName: string;
  title: string | null;
  ref: string | null;
  url: string | null;
  fields: DocEventFields;
  /** pr.merged, commit.pushed: every file the change touched. */
  files: string[];
  /** incident.*: the service the alert names, when it names one. */
  service: string | null;
}

/** What a delivery turned out to be. */
export type Parsed = { events: IncomingEvent[] } | { ignored: string } | { error: string };

export interface WebhookSourceAdapter {
  source: WebhookSource;
  /** How the tool is told to carry the secret, for the person setting it up. */
  howToAuthenticate: string;
  authenticate(headers: Headers, rawBody: string, secret: string): boolean;
  parse(headers: Headers, rawBody: string): Parsed;
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function jsonOf(rawBody: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(rawBody) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : []);

/** A time the tool gave, as ISO 8601, or null when it is not a time. */
function isoOf(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

// ---------------------------------------------------------------------------
// GitHub: a push to the repository's default branch. The secret is the one
// the webhook was created with on GitHub; GitHub signs every delivery with it
// (X-Hub-Signature-256). A push whose head commit names a pull request
// ("Merge pull request #512 …", "title (#512)") is one pr.merged event with
// every file the push changed; any other push is one commit.pushed per commit.
// ---------------------------------------------------------------------------

interface GithubCommit {
  id?: unknown;
  message?: unknown;
  timestamp?: unknown;
  url?: unknown;
  author?: unknown;
  added?: unknown;
  modified?: unknown;
  removed?: unknown;
}

/** The PR number a commit message names, if any. */
export function prNumberOf(message: string): number | null {
  const merge = /^Merge pull request #(\d+)/.exec(message);
  if (merge) return Number(merge[1]);
  const squash = /\(#(\d+)\)\s*$/m.exec(message.split("\n")[0]);
  return squash ? Number(squash[1]) : null;
}

/** The first line of a commit message, without a squash merge's "(#512)". */
function titleOf(message: string): string {
  return message.split("\n")[0].replace(/\s*\(#\d+\)\s*$/, "").trim();
}

function filesOf(commit: GithubCommit): string[] {
  return [...new Set([...strs(commit.added), ...strs(commit.modified), ...strs(commit.removed)])];
}

function authorOf(commit: GithubCommit, fallback: string): string {
  const a = obj(commit.author);
  return str(a?.username) ?? str(a?.name) ?? fallback;
}

export const github: WebhookSourceAdapter = {
  source: "github",
  howToAuthenticate: "On GitHub, add a webhook for push events with this URL and secret (content type: application/json).",
  authenticate(headers, rawBody, secret) {
    const given = headers.get("x-hub-signature-256") ?? "";
    const expected = `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
    return same(given, expected);
  },
  parse(headers, rawBody) {
    const event = headers.get("x-github-event") ?? "";
    if (event !== "push") return { ignored: `GitHub event ${event || "(none)"}; only push is read` };
    const body = jsonOf(rawBody);
    if (!body) return { error: "The body isn't a JSON object." };
    const repo = obj(body.repository);
    const branch = str(repo?.default_branch) ?? "main";
    if (body.ref !== `refs/heads/${branch}`) return { ignored: `a push to ${String(body.ref)}, not ${branch}` };
    const commits = (Array.isArray(body.commits) ? body.commits : []).filter((c): c is GithubCommit => !!obj(c));
    const head = obj(body.head_commit) as GithubCommit | null;
    const pusher = str(obj(body.pusher)?.name) ?? "GitHub";
    const repoUrl = str(repo?.html_url);
    if (!head || commits.length === 0) return { ignored: "a push with no commits" };
    const headMessage = str(head.message) ?? "";
    const at = isoOf(head.timestamp);
    if (!at) return { error: "The head commit has no timestamp." };
    const pr = prNumberOf(headMessage);
    if (pr !== null) {
      const files = [...new Set(commits.flatMap(filesOf))];
      return {
        events: [
          {
            kind: "pr.merged",
            externalId: String(pr),
            at,
            actorName: authorOf(head, pusher),
            title: titleOf(headMessage),
            ref: `#${pr}`,
            url: repoUrl ? `${repoUrl}/pull/${pr}` : null,
            fields: {},
            files,
            service: null,
          },
        ],
      };
    }
    const events: IncomingEvent[] = [];
    for (const commit of commits) {
      const sha = str(commit.id);
      const when = isoOf(commit.timestamp);
      if (!sha || !when) continue;
      events.push({
        kind: "commit.pushed",
        externalId: sha,
        at: when,
        actorName: authorOf(commit, pusher),
        title: titleOf(str(commit.message) ?? ""),
        ref: sha.slice(0, 7),
        url: str(commit.url),
        fields: {},
        files: filesOf(commit),
        service: null,
      });
    }
    return events.length ? { events } : { ignored: "a push whose commits have no id or time" };
  },
};

// ---------------------------------------------------------------------------
// Grafana OnCall (and Grafana IRM): an outgoing webhook on alert group events,
// with the secret as a bearer token in its Authorization header. The default
// payload is the whole context: `event` (type, time), `alert_group` (id,
// title, created_at, resolved_at, permalink, labels, state), `alert_payload`,
// `user` (who acted) and `integration`.
// ---------------------------------------------------------------------------

/** Which kinds of event Grafana's event types are; the rest are not the timeline's business. */
function grafanaKind(type: string): IncomingEvent["kind"] | null {
  const t = type.toLowerCase().replace(/[\s_-]+/g, " ").trim();
  if (["alert group created", "created", "escalation", "triggered", "trigger", "firing"].includes(t)) return "incident.triggered";
  if (["resolve", "resolved"].includes(t)) return "incident.resolved";
  return null;
}

export const grafana: WebhookSourceAdapter = {
  source: "grafana",
  howToAuthenticate: "In Grafana OnCall, add an outgoing webhook for alert group created and resolved events with this URL, and the header Authorization: Bearer <secret>.",
  authenticate(headers, _rawBody, secret) {
    const given = headers.get("authorization") ?? "";
    return same(given, `Bearer ${secret}`);
  },
  parse(_headers, rawBody) {
    const body = jsonOf(rawBody);
    if (!body) return { error: "The body isn't a JSON object." };
    const event = obj(body.event);
    const type = str(event?.type) ?? "";
    const kind = grafanaKind(type);
    if (!kind) return { ignored: `Grafana event ${type || "(none)"}; only alert group created and resolved are read` };
    const group = obj(body.alert_group);
    const id = str(group?.id) ?? str(body.alert_group_id) ?? (typeof group?.id === "number" ? String(group.id) : null);
    if (!id) return { error: "The payload names no alert group." };
    const payload = obj(body.alert_payload);
    const labels = { ...(obj(payload?.labels) ?? {}), ...(obj(group?.labels) ?? {}) };
    const integration = obj(body.integration);
    const service = str(labels.service) ?? str(payload?.service) ?? str(integration?.name);
    const severity = str(labels.severity) ?? str(payload?.severity);
    const createdAt = isoOf(group?.created_at) ?? isoOf(event?.time);
    const resolvedAt = isoOf(group?.resolved_at) ?? isoOf(event?.time);
    const at = kind === "incident.triggered" ? createdAt : resolvedAt;
    if (!at) return { error: "The alert group has no time." };
    const user = obj(body.user);
    const who = str(user?.username) ?? str(user?.name);
    const fields: DocEventFields = {
      ...(service ? { service } : {}),
      ...(severity ? { severity } : {}),
    };
    if (kind === "incident.resolved" && createdAt) fields.duration_s = Math.max(0, Math.round((Date.parse(at) - Date.parse(createdAt)) / 1000));
    return {
      events: [
        {
          kind,
          externalId: id,
          at,
          actorName: kind === "incident.resolved" && who ? who : "Grafana OnCall",
          title: str(group?.title),
          ref: id,
          url: str(group?.permalink),
          fields,
          files: [],
          service,
        },
      ],
    };
  },
};

export const WEBHOOK_ADAPTERS: Record<WebhookSource, WebhookSourceAdapter> = { github, grafana };
