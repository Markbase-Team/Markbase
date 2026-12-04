#!/usr/bin/env node
// The write-path canary: does a Markbase instance still take a document from
// an agent, give it back, change it and let it go, and does its MCP endpoint
// still shake hands? Node 22, no dependencies; one line per check; the exit
// code is the answer.
//
//   CANARY_API_KEY=mk_… node scripts/canary.mjs [--base <url>] [--commit <sha> [--repo <owner/name>]]
//
// --base     The instance (default https://markbase.so).
// --commit   Wait, up to five minutes, until GET /api/v1 says the instance
//            runs this commit before checking anything; for the smoke run
//            after a deploy (migrate.yml).
// --repo     The GitHub repository the commit is in. With it, a later
//            commit that includes this one also ends the wait: a merge that
//            lands right after this one can replace its deploy before it ever
//            goes live. GITHUB_TOKEN, when set, is sent to GitHub's API.
//
// The key belongs to a dedicated canary account: the document is created in
// that account's default vault and deleted at the end, or at the first
// failure. A check that fails or takes more than ten seconds fails the run.
// canary.yml runs this every fifteen minutes; a failed run is the alert
// (SELF-HOSTING.md, "Knowing when it breaks").

import { pathToFileURL } from "node:url";

export const STEP_TIMEOUT_MS = 10_000;
export const DEPLOY_WAIT_MS = 5 * 60_000;
export const DEPLOY_POLL_MS = 10_000;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const DRAFT = "Status: draft";
const CHECKED = "Status: checked";

/** The options every check reads; the tests pass a fake fetch and clock. */
function settings(options) {
  return {
    base: (options.base ?? "https://markbase.so").replace(/\/+$/, ""),
    key: options.key,
    commit: options.commit ?? null,
    repo: options.repo ?? null,
    githubToken: options.githubToken ?? null,
    fetch: options.fetch ?? globalThis.fetch,
    now: options.now ?? (() => performance.now()),
    sleep: options.sleep ?? sleep,
    log: options.log ?? ((line) => console.log(line)),
    stepTimeoutMs: options.stepTimeoutMs ?? STEP_TIMEOUT_MS,
    deployWaitMs: options.deployWaitMs ?? DEPLOY_WAIT_MS,
    deployPollMs: options.deployPollMs ?? DEPLOY_POLL_MS,
  };
}

/**
 * One request with the canary's key, cut off at the step timeout. Answers the
 * status and the parsed body (null when the body is not JSON).
 */
export async function call(s, method, path, body) {
  const headers = { authorization: `Bearer ${s.key}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await s.fetch(`${s.base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(s.stepTimeoutMs),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Not JSON: the status says enough.
  }
  return { status: res.status, json, text };
}

/** What was thrown, in one line. */
export function reason(thrown, stepTimeoutMs = STEP_TIMEOUT_MS) {
  if (thrown instanceof Error) return thrown.name === "TimeoutError" ? `no answer within ${stepTimeoutMs / 1000}s` : thrown.message;
  return String(thrown);
}

/**
 * Run one check, time it, print its line. The check throws to fail; a check
 * that takes longer than `limitMs` (the step timeout unless the check names
 * its own) fails too, whatever it answered. Returns the check's value, or
 * undefined after a failure.
 */
export async function check(s, name, run, results, limitMs = s.stepTimeoutMs) {
  const started = s.now();
  let value;
  let error = null;
  try {
    value = await run();
  } catch (thrown) {
    error = reason(thrown, s.stepTimeoutMs);
  }
  const ms = Math.round(s.now() - started);
  if (error === null && ms > limitMs) error = `took ${ms}ms, more than ${limitMs}ms`;
  const ok = error === null;
  results.push({ name, ok, ms, error });
  s.log(`${ok ? "ok  " : "FAIL"} ${name} (${ms}ms)${ok ? "" : `: ${error}`}`);
  return ok ? value : undefined;
}

function expectStatus(answer, wanted, what) {
  if (answer.status !== wanted) {
    // The API's refusals say `error` in a sentence; anything else is quoted as it came.
    const said = typeof answer.json?.error === "string" ? answer.json.error : answer.text.slice(0, 200);
    throw new Error(`${what} answered ${answer.status}, not ${wanted}${said ? `: ${said}` : ""}`);
  }
}

/**
 * Does `served` come after `s.commit` in the repository's history? GitHub's
 * compare API answers "ahead" when it does. Anything else, a failed request
 * included, is no: the wait goes on and its deadline still holds.
 */
export async function includesCommit(s, served) {
  if (s.repo === null || typeof served !== "string" || served === "") return false;
  const headers = { accept: "application/vnd.github+json" };
  if (s.githubToken) headers.authorization = `Bearer ${s.githubToken}`;
  try {
    const res = await s.fetch(`https://api.github.com/repos/${s.repo}/compare/${s.commit}...${served}`, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(s.stepTimeoutMs),
    });
    if (res.status !== 200) return false;
    return JSON.parse(await res.text())?.status === "ahead";
  } catch {
    return false;
  }
}

/**
 * Poll GET /api/v1 until its `commit` is the one being deployed, or (with a
 * repository) a later one that includes it. Vercel
 * promotes a build only after migrate.yml's "Database ready", so right after
 * that check the domain still serves the previous commit for a while.
 */
export async function waitForCommit(s) {
  const deadline = s.now() + s.deployWaitMs;
  let seen = "nothing yet";
  for (;;) {
    try {
      const answer = await call(s, "GET", "/api/v1");
      seen = answer.status === 200 ? String(answer.json?.commit ?? null) : `HTTP ${answer.status}`;
      if (answer.status === 200 && answer.json?.commit === s.commit) return;
      if (answer.status === 200 && (await includesCommit(s, answer.json?.commit))) {
        s.log(`${s.base} serves ${answer.json.commit}, a later commit that includes ${s.commit}`);
        return;
      }
    } catch (thrown) {
      seen = reason(thrown, s.stepTimeoutMs);
    }
    if (s.now() >= deadline) {
      throw new Error(`${s.base} still serves ${seen}, not ${s.commit}, after ${Math.round(s.deployWaitMs / 1000)}s`);
    }
    await s.sleep(s.deployPollMs);
  }
}

/**
 * The checks, in order. Returns { ok, results }; `ok` is the exit code's
 * source. A failure after the document was created still tries to delete it,
 * so the canary vault does not fill up with the runs that found a problem.
 */
export async function runCanary(options) {
  const s = settings(options);
  const results = [];
  if (!s.key) {
    s.log("FAIL no key: set CANARY_API_KEY to an API key of the canary account");
    return { ok: false, results: [{ name: "key", ok: false, ms: 0, error: "CANARY_API_KEY is not set" }] };
  }

  if (s.commit !== null) {
    // The wait is bounded by its own deadline, not the step timeout: Vercel
    // promotes the build some seconds after "Database ready", and that wait
    // is not the instance being slow.
    const waited = await check(
      s,
      `deployed ${s.commit.slice(0, 7)}`,
      () => waitForCommit(s).then(() => true),
      results,
      s.deployWaitMs + s.stepTimeoutMs
    );
    if (waited === undefined) return { ok: false, results };
  }

  const title = `Canary ${new Date().toISOString()}`;
  const id = await check(
    s,
    "create document",
    async () => {
      const answer = await call(s, "POST", "/api/v1/docs", { title, content: `# Canary\n\n${DRAFT}\n` });
      expectStatus(answer, 201, "POST /api/v1/docs");
      const docId = answer.json?.doc?.id;
      if (typeof docId !== "string") throw new Error("POST /api/v1/docs answered without doc.id");
      return docId;
    },
    results
  );
  if (id === undefined) return { ok: false, results };

  let failed = false;
  const read = async (expectedLine) => {
    const answer = await call(s, "GET", `/api/v1/docs/${id}`);
    expectStatus(answer, 200, "GET /api/v1/docs/{id}");
    const content = answer.json?.doc?.content;
    if (typeof content !== "string" || !content.includes(expectedLine)) {
      throw new Error(`GET /api/v1/docs/{id} answered without "${expectedLine}" in the content`);
    }
    return true;
  };

  if ((await check(s, "read it back", () => read(DRAFT), results)) === undefined) failed = true;

  if (!failed) {
    const edited = await check(
      s,
      "edit a passage",
      async () => {
        const answer = await call(s, "POST", `/api/v1/docs/${id}/edits`, { quote: DRAFT, insert: CHECKED });
        expectStatus(answer, 200, "POST /api/v1/docs/{id}/edits");
        return true;
      },
      results
    );
    if (edited === undefined) failed = true;
  }

  if (!failed && (await check(s, "read the edit", () => read(CHECKED), results)) === undefined) failed = true;

  const deleted = await check(
    s,
    "delete it",
    async () => {
      const answer = await call(s, "DELETE", `/api/v1/docs/${id}`);
      expectStatus(answer, 200, "DELETE /api/v1/docs/{id}");
      return true;
    },
    results
  );
  if (deleted === undefined) failed = true;

  const mcp = await check(
    s,
    "mcp handshake",
    async () => {
      const answer = await call(s, "POST", "/mcp", {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "markbase-canary", version: "1" } },
      });
      expectStatus(answer, 200, "POST /mcp initialize");
      const server = answer.json?.result?.serverInfo?.name;
      if (server !== "markbase-docs") throw new Error(`POST /mcp initialize answered serverInfo ${JSON.stringify(server ?? null)}`);
      return true;
    },
    results
  );
  if (mcp === undefined) failed = true;

  return { ok: !failed, results };
}

/** The command line: --base <url>, --commit <sha>, --repo <owner/name>; the keys from the environment. */
export function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--base" || arg === "--commit" || arg === "--repo") {
      const value = argv[++i];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      options[arg.slice(2)] = value;
    } else {
      throw new Error(`unknown argument ${arg}`);
    }
  }
  return options;
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (thrown) {
    console.error(`${reason(thrown)}\nusage: canary.mjs [--base <url>] [--commit <sha> [--repo <owner/name>]]`);
    return 2;
  }
  const { ok, results } = await runCanary({ ...options, key: env.CANARY_API_KEY, githubToken: env.GITHUB_TOKEN });
  const failed = results.filter((r) => !r.ok).length;
  console.log(ok ? `All ${results.length} checks passed.` : `${failed} of ${results.length} checks failed.`);
  return ok ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main();
}
