import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

// Failures to Sentry without the SDK: the DSN to its envelope endpoint, the
// envelope's three lines, and a reporter that posts them after the answer and
// never adds a failure of its own.

let afterThrows = true;
const scheduled: (() => Promise<void>)[] = [];
vi.mock("next/server", async (importOriginal) => {
  const original = await importOriginal<typeof import("next/server")>();
  return {
    ...original,
    after: (task: () => Promise<void>) => {
      if (afterThrows) throw new Error("`after` was called outside a request scope.");
      scheduled.push(task);
    },
  };
});

const { parseDsn, sentryOrigin, envelopeFor, afterAnswer, sentryReporter } = await import("../src/lib/sentry");
type Post = import("../src/lib/sentry").Post;

const accepted = () => vi.fn<Post>(async () => ({ ok: true, status: 200 }));

const DSN = "https://abc123@o456.ingest.sentry.io/789";
const AT = new Date("2026-12-01T10:00:00.000Z");
const ID = "0123456789abcdef0123456789abcdef";

let error: MockInstance;
beforeEach(() => {
  error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  scheduled.length = 0;
  afterThrows = true;
});
afterEach(() => {
  error.mockRestore();
});

describe("parseDsn", () => {
  it("builds the envelope endpoint from the host and the project, and keeps the key", () => {
    expect(parseDsn(DSN)).toEqual({ envelopeUrl: "https://o456.ingest.sentry.io/api/789/envelope/", publicKey: "abc123" });
  });

  it("keeps the path of a self-hosted Sentry under one", () => {
    expect(parseDsn("http://key@sentry.example.com/errors/42/")).toEqual({
      envelopeUrl: "http://sentry.example.com/errors/api/42/envelope/",
      publicKey: "key",
    });
  });

  it("is null for anything that is not a DSN", () => {
    expect(parseDsn("not a url")).toBeNull();
    expect(parseDsn("https://o456.ingest.sentry.io/789")).toBeNull();
    expect(parseDsn("https://key@o456.ingest.sentry.io")).toBeNull();
    expect(parseDsn("ftp://key@host/1")).toBeNull();
  });
});

describe("sentryOrigin", () => {
  it("is the commit and the Vercel environment when the build knows them", () => {
    expect(sentryOrigin({ VERCEL_GIT_COMMIT_SHA: "abc", VERCEL_ENV: "production" })).toEqual({ release: "abc", environment: "production" });
  });

  it("is no release and self-hosted elsewhere", () => {
    expect(sentryOrigin({})).toEqual({ release: null, environment: "self-hosted" });
  });
});

describe("envelopeFor", () => {
  const failure = { code: "unexpected" as const, detail: "boom" };

  it("is three lines: the header with the DSN, the item header, the event", () => {
    const thrown = new TypeError("boom");
    const lines = envelopeFor(DSN, "docs_createDoc", thrown, failure, { release: "abc", environment: "production" }, AT, ID).split("\n");
    expect(lines).toHaveLength(4);
    expect(lines[3]).toBe("");
    expect(JSON.parse(lines[0])).toEqual({ event_id: ID, sent_at: "2026-12-01T10:00:00.000Z", dsn: DSN });
    expect(JSON.parse(lines[1])).toEqual({ type: "event" });
    expect(JSON.parse(lines[2])).toEqual({
      event_id: ID,
      timestamp: "2026-12-01T10:00:00.000Z",
      platform: "node",
      level: "error",
      logger: "docs_createDoc",
      environment: "production",
      release: "abc",
      tags: { where: "docs_createDoc", code: "unexpected" },
      exception: { values: [{ type: "TypeError", value: "boom" }] },
      extra: { detail: "boom", stack: thrown.stack },
    });
  });

  it("names what was thrown an Error when it was not one, with no stack and no release", () => {
    const event = JSON.parse(envelopeFor(DSN, "x", { code: "23502", message: "null value" }, failure, { release: null, environment: "self-hosted" }, AT, ID).split("\n")[2]);
    expect(event.release).toBeUndefined();
    expect(event.exception).toEqual({ values: [{ type: "Error", value: "null value" }] });
    expect(event.extra).toEqual({ detail: "boom", stack: null });
  });

  it("has no stack for an Error without one", () => {
    const thrown = new Error("bare");
    thrown.stack = undefined;
    const event = JSON.parse(envelopeFor(DSN, "x", thrown, failure, { release: null, environment: "self-hosted" }, AT, ID).split("\n")[2]);
    expect(event.extra.stack).toBeNull();
  });
});

describe("afterAnswer", () => {
  it("hands the task to Next's after inside a request", async () => {
    afterThrows = false;
    const task = vi.fn(async () => undefined);
    await afterAnswer(task);
    expect(task).not.toHaveBeenCalled();
    expect(scheduled).toEqual([task]);
  });

  it("runs the task itself where there is no request to be after", async () => {
    const task = vi.fn(async () => undefined);
    await afterAnswer(task);
    expect(task).toHaveBeenCalledOnce();
  });
});

describe("sentryReporter", () => {
  const origin = { release: "abc", environment: "production" };
  const now = (task: () => Promise<void>) => task();

  it("is null with no DSN, and says nothing", () => {
    expect(sentryReporter(undefined)).toBeNull();
    expect(sentryReporter("")).toBeNull();
    expect(error).not.toHaveBeenCalled();
  });

  it("is null for a value that is not a DSN, and says so once", () => {
    expect(sentryReporter("nonsense")).toBeNull();
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/^\[sentry\] SENTRY_DSN is not a DSN/));
  });

  it("posts one envelope per failure to the project's endpoint, signed with the key", async () => {
    const send = accepted();
    const report = sentryReporter(DSN, send, origin, now);
    expect(report).not.toBeNull();
    await report!("docs_createDoc", new Error("boom"), { code: "unexpected", detail: "boom" });
    expect(send).toHaveBeenCalledOnce();
    const [url, init] = send.mock.calls[0]!;
    expect(url).toBe("https://o456.ingest.sentry.io/api/789/envelope/");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({
      "content-type": "application/x-sentry-envelope",
      "x-sentry-auth": "Sentry sentry_version=7, sentry_client=markbase-web/1, sentry_key=abc123",
    });
    const [header, item, event] = init.body.trimEnd().split("\n").map((line: string) => JSON.parse(line));
    expect(header.dsn).toBe(DSN);
    expect(header.event_id).toMatch(/^[0-9a-f]{32}$/);
    expect(item).toEqual({ type: "event" });
    expect(event).toMatchObject({ logger: "docs_createDoc", release: "abc", exception: { values: [{ value: "boom" }] } });
    expect(error).not.toHaveBeenCalled();
  });

  it("schedules the post after the answer by default", async () => {
    afterThrows = false;
    const send = accepted();
    await sentryReporter(DSN, send, origin)!("x", new Error("boom"), { code: "unexpected", detail: "boom" });
    expect(send).not.toHaveBeenCalled();
    expect(scheduled).toHaveLength(1);
    await scheduled[0]!();
    expect(send).toHaveBeenCalledOnce();
  });

  it("reads the release and the environment from the process by default", async () => {
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "def");
    vi.stubEnv("VERCEL_ENV", "preview");
    const send = accepted();
    await sentryReporter(DSN, send, undefined, now)!("x", new Error("boom"), { code: "unexpected", detail: "boom" });
    vi.unstubAllEnvs();
    const event = JSON.parse(send.mock.calls[0]![1].body.split("\n")[2]!);
    expect(event).toMatchObject({ release: "def", environment: "preview" });
  });

  it("logs a refusal and a network failure, and neither throws nor rejects", async () => {
    const refused = sentryReporter(DSN, async () => ({ ok: false, status: 429 }), origin, now)!;
    await refused("x", new Error("boom"), { code: "unexpected", detail: "boom" });
    expect(error).toHaveBeenCalledWith("[sentry] the envelope endpoint answered 429");
    const down = sentryReporter(DSN, async () => Promise.reject(new Error("ENOTFOUND")), origin, now)!;
    await down("x", new Error("boom"), { code: "unexpected", detail: "boom" });
    expect(error).toHaveBeenCalledWith("[sentry] the envelope was not sent: ENOTFOUND");
  });
});
