import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

// The canary against a fake instance: every check's pass and every way it
// fails, the wait for a deploy, and what the command prints and exits with.

// The entry point runs when the script is node's argument. Modules evaluate
// once, so the first import is the one with that set up: no key in the
// environment, so it fails at once without reaching for the network.
const script = fileURLToPath(new URL("./canary.mjs", import.meta.url));
const savedArgv = process.argv;
const savedKey = process.env.CANARY_API_KEY;
process.argv = [process.argv[0], script];
delete process.env.CANARY_API_KEY;
const entryLines = [];
const entryLog = vi.spyOn(console, "log").mockImplementation((line) => entryLines.push(line));
const canary = await import("./canary.mjs");
entryLog.mockRestore();
const entryExit = process.exitCode;
process.exitCode = undefined;
process.argv = savedArgv;
if (savedKey !== undefined) process.env.CANARY_API_KEY = savedKey;

const { runCanary, reason, parseArgs, main, STEP_TIMEOUT_MS } = canary;

const DOC = "d1";
const timeout = () => new DOMException("The operation was aborted due to timeout", "TimeoutError");

function answer(status, body) {
  return { status, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) };
}

/**
 * A fake markbase.so with the happy path, any route replaced by `overrides`
 * (`"POST /api/v1/docs": (init) => answer(...)`; a handler that returns an
 * Error has fetch throw it).
 */
function instance(overrides = {}) {
  const calls = [];
  const state = { content: "", commit: null };
  const routes = {
    "GET /api/v1": () => answer(200, { name: "Markbase agent API", commit: state.commit }),
    "POST /api/v1/docs": (init) => {
      state.content = JSON.parse(init.body).content;
      return answer(201, { doc: { id: DOC, title: JSON.parse(init.body).title } });
    },
    [`GET /api/v1/docs/${DOC}`]: () => answer(200, { doc: { id: DOC, content: state.content } }),
    [`POST /api/v1/docs/${DOC}/edits`]: (init) => {
      const { quote, insert } = JSON.parse(init.body);
      state.content = state.content.replace(quote, insert);
      return answer(200, { ok: true });
    },
    [`DELETE /api/v1/docs/${DOC}`]: () => answer(200, { ok: true }),
    "POST /mcp": () => answer(200, { jsonrpc: "2.0", id: 1, result: { serverInfo: { name: "markbase-docs" } } }),
    ...overrides,
  };
  const fetch = async (url, init) => {
    const key = `${init.method} ${new URL(url).pathname}`;
    calls.push({ key, url, init });
    const route = routes[key];
    if (!route) throw new Error(`the fake has no route ${key}`);
    const result = route(init);
    if (result instanceof Error) throw result;
    return result;
  };
  return { fetch, calls, state };
}

/** A sequence of answers for one route, the last repeated. */
function sequence(...answers) {
  return () => (answers.length > 1 ? answers.shift() : answers[0]);
}

async function run(overrides = {}, options = {}) {
  const inst = instance(overrides);
  const lines = [];
  const result = await runCanary({
    base: "https://markbase.test/",
    key: "mk_test",
    fetch: inst.fetch,
    now: () => 0,
    sleep: async () => undefined,
    log: (line) => lines.push(line),
    ...options,
  });
  return { ...result, lines, calls: inst.calls.map((c) => c.key), inst };
}

const names = (results) => results.map((r) => `${r.ok ? "ok" : "FAIL"} ${r.name}`);

describe("the command", () => {
  it("runs when the script is node's argument, and with no key says so and exits 1", () => {
    expect(entryExit).toBe(1);
    expect(entryLines).toEqual(["FAIL no key: set CANARY_API_KEY to an API key of the canary account", "1 of 1 checks failed."]);
  });
});

describe("runCanary, the happy path", () => {
  it("creates, reads, edits, reads, deletes and shakes hands, one line each, with the key on every request", async () => {
    const { ok, results, lines, calls, inst } = await run();
    expect(ok).toBe(true);
    expect(names(results)).toEqual(["ok create document", "ok read it back", "ok edit a passage", "ok read the edit", "ok delete it", "ok mcp handshake"]);
    expect(lines).toEqual(results.map((r) => `ok   ${r.name} (0ms)`));
    expect(calls).toEqual([
      "POST /api/v1/docs",
      `GET /api/v1/docs/${DOC}`,
      `POST /api/v1/docs/${DOC}/edits`,
      `GET /api/v1/docs/${DOC}`,
      `DELETE /api/v1/docs/${DOC}`,
      "POST /mcp",
    ]);
    for (const { init } of inst.calls) {
      expect(init.headers.authorization).toBe("Bearer mk_test");
      expect(init.signal).toBeInstanceOf(AbortSignal);
      expect(init.body === undefined).toBe(init.headers["content-type"] === undefined);
    }
    // The trailing slash of the base is dropped, so the path is not doubled.
    expect(inst.calls[0].url).toBe("https://markbase.test/api/v1/docs");
    const created = JSON.parse(inst.calls[0].init.body);
    expect(created.title).toMatch(/^Canary \d{4}-\d{2}-\d{2}T/);
    expect(created.content).toBe("# Canary\n\nStatus: draft\n");
    expect(JSON.parse(inst.calls[2].init.body)).toEqual({ quote: "Status: draft", insert: "Status: checked" });
    expect(JSON.parse(inst.calls[5].init.body)).toMatchObject({ method: "initialize", params: { clientInfo: { name: "markbase-canary" } } });
  });

  it("fails without a key before touching the instance", async () => {
    const { ok, results, lines, calls } = await run({}, { key: undefined });
    expect(ok).toBe(false);
    expect(results).toEqual([{ name: "key", ok: false, ms: 0, error: "CANARY_API_KEY is not set" }]);
    expect(lines).toEqual(["FAIL no key: set CANARY_API_KEY to an API key of the canary account"]);
    expect(calls).toEqual([]);
  });
});

describe("runCanary, waiting for a deploy", () => {
  it("polls GET /api/v1 until it says the commit, then checks", async () => {
    const { ok, results, lines, calls } = await run(
      {
        "GET /api/v1": sequence(answer(200, { commit: null }), answer(503, "upstream"), answer(200, { commit: "old" }), answer(200, { commit: "abcdef1234" })),
      },
      { commit: "abcdef1234" }
    );
    expect(ok).toBe(true);
    expect(names(results)[0]).toBe("ok deployed abcdef1");
    expect(lines[0]).toBe("ok   deployed abcdef1 (0ms)");
    expect(calls.slice(0, 5)).toEqual(["GET /api/v1", "GET /api/v1", "GET /api/v1", "GET /api/v1", "POST /api/v1/docs"]);
    expect(results).toHaveLength(7);
  });

  it("passes a deploy that takes longer than a step to go live, then holds the checks to the step timeout", async () => {
    let t = 0;
    const { ok, results, lines } = await run(
      { "GET /api/v1": sequence(answer(200, { commit: "old" }), answer(200, { commit: "old" }), answer(200, { commit: "new" })) },
      { commit: "new", now: () => t, sleep: async (ms) => (t += ms) }
    );
    expect(ok).toBe(true);
    expect(lines[0]).toBe("ok   deployed new (20000ms)");
    expect(results.every((r) => r.ok)).toBe(true);
  });

  it("gives up after the wait, saying what the domain serves instead, and checks nothing", async () => {
    let t = 0;
    const { ok, results, lines, calls } = await run(
      { "GET /api/v1": sequence(answer(503, ""), answer(200, { commit: "old" })) },
      { commit: "new", now: () => t, sleep: async (ms) => (t += ms), deployWaitMs: 20_000, deployPollMs: 10_000 }
    );
    expect(ok).toBe(false);
    expect(names(results)).toEqual(["FAIL deployed new"]);
    expect(lines).toEqual(["FAIL deployed new (20000ms): https://markbase.test still serves old, not new, after 20s"]);
    expect(calls).toEqual(["GET /api/v1", "GET /api/v1", "GET /api/v1"]);
  });

  it("counts a manifest that does not answer as what the domain serves", async () => {
    let t = 0;
    const { lines } = await run(
      { "GET /api/v1": () => timeout() },
      { commit: "new", now: () => t, sleep: async (ms) => (t += ms), deployWaitMs: 10_000, deployPollMs: 10_000 }
    );
    expect(lines).toEqual(["FAIL deployed new (10000ms): https://markbase.test still serves no answer within 10s, not new, after 10s"]);
  });
});

describe("runCanary, when a later merge replaces the deploy", () => {
  const compare = "GET /repos/o/r/compare/new...later";

  it("ends the wait on a later commit GitHub says includes this one, sending the token", async () => {
    const { ok, results, lines, inst } = await run(
      {
        "GET /api/v1": () => answer(200, { commit: "later" }),
        [compare]: () => answer(200, { status: "ahead" }),
      },
      { commit: "new", repo: "o/r", githubToken: "ghs_test" }
    );
    expect(ok).toBe(true);
    expect(lines.slice(0, 2)).toEqual(["https://markbase.test serves later, a later commit that includes new", "ok   deployed new (0ms)"]);
    expect(results).toHaveLength(7);
    const asked = inst.calls.find((c) => c.key === compare);
    expect(asked.url).toBe("https://api.github.com/repos/o/r/compare/new...later");
    expect(asked.init.headers.authorization).toBe("Bearer ghs_test");
  });

  it("keeps waiting on an older commit, a refusal, a failed request or no commit at all", async () => {
    let t = 0;
    const { ok, lines, calls, inst } = await run(
      {
        "GET /api/v1": sequence(
          answer(200, { commit: "later" }),
          answer(200, { commit: "later" }),
          answer(200, { commit: "later" }),
          answer(200, { commit: null }),
          answer(200, { commit: "later" })
        ),
        [compare]: sequence(answer(200, { status: "behind" }), answer(403, "rate limited"), new Error("network down"), answer(200, "not json")),
      },
      { commit: "new", repo: "o/r", now: () => t, sleep: async (ms) => (t += ms), deployWaitMs: 40_000, deployPollMs: 10_000 }
    );
    expect(ok).toBe(false);
    expect(lines).toEqual(["FAIL deployed new (40000ms): https://markbase.test still serves later, not new, after 40s"]);
    expect(calls.filter((c) => c === compare)).toHaveLength(4);
    expect(inst.calls.find((c) => c.key === compare).init.headers.authorization).toBeUndefined();
  });

  it("does not ask GitHub without a repository", async () => {
    const { ok, calls } = await run(
      { "GET /api/v1": () => answer(200, { commit: "later" }) },
      { commit: "new", deployWaitMs: 0 }
    );
    expect(ok).toBe(false);
    expect(calls).toEqual(["GET /api/v1"]);
  });
});

describe("runCanary, when a check fails", () => {
  it("stops at a create that is refused, with the instance's words", async () => {
    const { ok, results, lines, calls } = await run({
      "POST /api/v1/docs": () => answer(500, { error: "Something went wrong on this Markbase instance.", code: "unexpected" }),
    });
    expect(ok).toBe(false);
    expect(names(results)).toEqual(["FAIL create document"]);
    expect(lines).toEqual(["FAIL create document (0ms): POST /api/v1/docs answered 500, not 201: Something went wrong on this Markbase instance."]);
    expect(calls).toEqual(["POST /api/v1/docs"]);
  });

  it("stops at a create that answers without an id", async () => {
    const { lines } = await run({ "POST /api/v1/docs": () => answer(201, { doc: {} }) });
    expect(lines).toEqual(["FAIL create document (0ms): POST /api/v1/docs answered without doc.id"]);
  });

  it("skips the edit when the read fails, and still deletes and shakes hands", async () => {
    const { ok, results, lines } = await run({ [`GET /api/v1/docs/${DOC}`]: () => answer(200, { doc: { id: DOC, content: 42 } }) });
    expect(ok).toBe(false);
    expect(names(results)).toEqual(["ok create document", "FAIL read it back", "ok delete it", "ok mcp handshake"]);
    expect(lines[1]).toBe('FAIL read it back (0ms): GET /api/v1/docs/{id} answered without "Status: draft" in the content');
  });

  it("skips reading the edit when the edit fails, and still deletes", async () => {
    const { ok, results, lines } = await run({ [`POST /api/v1/docs/${DOC}/edits`]: () => answer(422, { error: "Anchor not found: Status: draft" }) });
    expect(ok).toBe(false);
    expect(names(results)).toEqual(["ok create document", "ok read it back", "FAIL edit a passage", "ok delete it", "ok mcp handshake"]);
    expect(lines[2]).toBe("FAIL edit a passage (0ms): POST /api/v1/docs/{id}/edits answered 200, not 200: Anchor not found: Status: draft".replace("answered 200", "answered 422"));
  });

  it("fails when the edit was accepted but the document does not show it", async () => {
    const { ok, results, lines } = await run({ [`POST /api/v1/docs/${DOC}/edits`]: () => answer(200, { ok: true }) });
    expect(ok).toBe(false);
    expect(names(results)).toEqual(["ok create document", "ok read it back", "ok edit a passage", "FAIL read the edit", "ok delete it", "ok mcp handshake"]);
    expect(lines[3]).toBe('FAIL read the edit (0ms): GET /api/v1/docs/{id} answered without "Status: checked" in the content');
  });

  it("fails on a delete that is refused, quoting a body that is not JSON, or none", async () => {
    const text = await run({ [`DELETE /api/v1/docs/${DOC}`]: () => answer(500, "Internal Server Error") });
    expect(text.ok).toBe(false);
    expect(text.lines[4]).toBe("FAIL delete it (0ms): DELETE /api/v1/docs/{id} answered 500, not 200: Internal Server Error");
    const empty = await run({ [`DELETE /api/v1/docs/${DOC}`]: () => answer(502, "") });
    expect(empty.lines[4]).toBe("FAIL delete it (0ms): DELETE /api/v1/docs/{id} answered 502, not 200");
    const json = await run({ [`DELETE /api/v1/docs/${DOC}`]: () => answer(503, { code: "busy" }) });
    expect(json.lines[4]).toBe('FAIL delete it (0ms): DELETE /api/v1/docs/{id} answered 503, not 200: {"code":"busy"}');
  });

  it("fails on a handshake that is refused or answered by something else", async () => {
    const refused = await run({ "POST /mcp": () => answer(401, { jsonrpc: "2.0", id: null, error: { code: -32001, message: "Invalid API key." } }) });
    expect(refused.ok).toBe(false);
    expect(refused.lines[5]).toBe(
      'FAIL mcp handshake (0ms): POST /mcp initialize answered 401, not 200: {"jsonrpc":"2.0","id":null,"error":{"code":-32001,"message":"Invalid API key."}}'
    );
    const other = await run({ "POST /mcp": () => answer(200, { jsonrpc: "2.0", id: 1, result: { serverInfo: { name: "something" } } }) });
    expect(other.lines[5]).toBe('FAIL mcp handshake (0ms): POST /mcp initialize answered serverInfo "something"');
    const none = await run({ "POST /mcp": () => answer(200, { jsonrpc: "2.0", id: 1, error: { code: -32601 } }) });
    expect(none.lines[5]).toBe("FAIL mcp handshake (0ms): POST /mcp initialize answered serverInfo null");
  });

  it("fails a check that does not answer in time, or throws anything else", async () => {
    const slow = await run({ "POST /api/v1/docs": () => timeout() });
    expect(slow.lines).toEqual(["FAIL create document (0ms): no answer within 10s"]);
    const odd = await run({ "POST /api/v1/docs": () => new Error("ECONNRESET") });
    expect(odd.lines).toEqual(["FAIL create document (0ms): ECONNRESET"]);
    const inst = instance();
    const lines = [];
    const { ok } = await runCanary({
      base: "https://markbase.test",
      key: "k",
      fetch: async () => {
        throw "unplugged";
      },
      now: () => 0,
      log: (line) => lines.push(line),
    });
    expect(ok).toBe(false);
    expect(lines).toEqual(["FAIL create document (0ms): unplugged"]);
    expect(inst.calls).toEqual([]);
  });

  it("fails a check that answers, but took more than the step timeout", async () => {
    let t = 0;
    const { ok, lines } = await run(
      {
        [`GET /api/v1/docs/${DOC}`]: () => {
          t += 5_001;
          return answer(200, { doc: { id: DOC, content: "Status: draft" } });
        },
      },
      { now: () => t, stepTimeoutMs: 5_000 }
    );
    expect(ok).toBe(false);
    expect(lines[1]).toBe("FAIL read it back (5001ms): took 5001ms, more than 5000ms");
  });
});

describe("sleep", () => {
  it("waits about that long", async () => {
    const before = performance.now();
    await canary.sleep(20);
    expect(performance.now() - before).toBeGreaterThanOrEqual(15);
  });
});

describe("reason", () => {
  it("names a timeout by the default step timeout when none is given", () => {
    expect(reason(timeout())).toBe(`no answer within ${STEP_TIMEOUT_MS / 1000}s`);
    expect(reason(timeout(), 3000)).toBe("no answer within 3s");
    expect(reason(new Error("x"))).toBe("x");
    expect(reason(7)).toBe("7");
  });
});

describe("parseArgs", () => {
  it("reads --base and --commit, and nothing else", () => {
    expect(parseArgs([])).toEqual({});
    expect(parseArgs(["--base", "https://x.test", "--commit", "abc", "--repo", "o/r"])).toEqual({ base: "https://x.test", commit: "abc", repo: "o/r" });
    expect(() => parseArgs(["--commit"])).toThrow("--commit needs a value");
    expect(() => parseArgs(["--verbose"])).toThrow("unknown argument --verbose");
  });
});

describe("main", () => {
  const logged = [];
  const errors = [];
  let log;
  let error;
  afterEach(() => {
    log?.mockRestore();
    error?.mockRestore();
    vi.unstubAllGlobals();
    logged.length = 0;
    errors.length = 0;
  });

  it("exits 2 on an argument it does not know, with the usage", async () => {
    error = vi.spyOn(console, "error").mockImplementation((line) => errors.push(line));
    expect(await main(["--bogus"], {})).toBe(2);
    expect(errors).toEqual(["unknown argument --bogus\nusage: canary.mjs [--base <url>] [--commit <sha> [--repo <owner/name>]]"]);
  });

  it("exits 1 when a check fails, counting them", async () => {
    log = vi.spyOn(console, "log").mockImplementation((line) => logged.push(line));
    expect(await main([], {})).toBe(1);
    expect(logged.at(-1)).toBe("1 of 1 checks failed.");
  });

  it("exits 0 when every check passes, against the base given", async () => {
    const inst = instance();
    vi.stubGlobal("fetch", inst.fetch);
    log = vi.spyOn(console, "log").mockImplementation((line) => logged.push(line));
    expect(await main(["--base", "https://markbase.test"], { CANARY_API_KEY: "mk_test" })).toBe(0);
    expect(logged).toHaveLength(7);
    expect(logged.at(-1)).toBe("All 6 checks passed.");
    expect(inst.calls[0].url).toBe("https://markbase.test/api/v1/docs");
  });
});
