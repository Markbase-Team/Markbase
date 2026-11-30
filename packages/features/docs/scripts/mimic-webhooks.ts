// Mimic what GitHub and Grafana OnCall send, at a Markbase webhook, so the
// timeline can be seen fed without either tool. The deliveries are signed
// and tokened the way the tools do it, so the receiver is exercised for real.
//
//   npx tsx packages/features/docs/scripts/mimic-webhooks.ts <url> <secret> github [files...]
//   npx tsx packages/features/docs/scripts/mimic-webhooks.ts <url> <secret> grafana created|resolved [service] [severity]
//
// <url> and <secret> are what docs_createWebhook gave (the MCP tool, or
// POST /api/v1/docs/webhooks). GitHub: a push to main merging PR #512 that
// changed the files given (default src/api/errors.ts). Grafana: an alert
// group created, or resolved 38 minutes later, for the service (default api).
import { createHmac } from "node:crypto";

const [url, secret, source, ...rest] = process.argv.slice(2);
if (!url || !secret || !source) {
  console.error("usage: mimic-webhooks.ts <url> <secret> github [files...] | grafana created|resolved [service] [severity]");
  process.exit(2);
}

const now = new Date();
const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000).toISOString();

function githubDelivery(files: string[]): { body: string; headers: Record<string, string> } {
  const commit = {
    id: "f00ba4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1",
    message: "feat(api): retry budget per route (#512)",
    timestamp: minutesAgo(45),
    url: "https://github.com/acme/api/commit/f00ba4e",
    author: { name: "Sam Lee", username: "sam" },
    added: [],
    modified: files,
    removed: [],
  };
  const body = JSON.stringify({
    ref: "refs/heads/main",
    repository: { html_url: "https://github.com/acme/api", default_branch: "main" },
    pusher: { name: "sam" },
    head_commit: commit,
    commits: [commit],
  });
  return { body, headers: { "x-github-event": "push", "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}` } };
}

function grafanaDelivery(state: string, service: string, severity: string): { body: string; headers: Record<string, string> } {
  const resolved = state === "resolved";
  const body = JSON.stringify({
    event: { type: resolved ? "resolve" : "alert group created", time: now.toISOString() },
    user: resolved ? { id: "U1", username: "sam", name: "Sam Lee" } : null,
    alert_group: {
      id: "I5HXK5V2",
      title: `${service} 5xx spike`,
      created_at: minutesAgo(38),
      resolved_at: resolved ? now.toISOString() : null,
      permalink: "https://grafana.example/a/alert-groups/I5HXK5V2",
      labels: { severity },
      state: resolved ? "resolved" : "firing",
    },
    alert_payload: { labels: { service, severity } },
    integration: { id: "C1", name: `Alertmanager ${service}` },
  });
  return { body, headers: { authorization: `Bearer ${secret}` } };
}

const delivery =
  source === "github"
    ? githubDelivery(rest.length ? rest : ["src/api/errors.ts"])
    : source === "grafana"
      ? grafanaDelivery(rest[0] ?? "created", rest[1] ?? "api", rest[2] ?? "sev1")
      : null;
if (!delivery) {
  console.error(`unknown source ${source}: github or grafana`);
  process.exit(2);
}

const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...delivery.headers }, body: delivery.body });
console.log(res.status, await res.text());
