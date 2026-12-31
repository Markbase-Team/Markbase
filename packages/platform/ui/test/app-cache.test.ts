import { beforeEach, describe, expect, it, vi } from "vitest";

// An invalidation while a request is on its way: that answer may predate the
// change, so it is neither kept nor shared with whoever asks next.

const answers: ((body: unknown) => void)[] = [];
vi.mock("@markbase/shared/api-client", () => ({
  api: {
    request: () => new Promise((done) => answers.push((body) => done({ ok: true, json: async () => body }))),
  },
}));

const { cachedGet, invalidateCache, invalidateUrl, peekGet } = await import("../src/app-cache");
const URL = "/api/v1/docs?vault=v";

beforeEach(() => {
  invalidateCache();
  answers.length = 0;
});

describe.each([
  ["invalidateUrl", () => invalidateUrl(URL)],
  ["invalidateCache", () => invalidateCache("/api/v1/docs?")],
])("%s during a request", (_name, invalidate) => {
  it("asks again, and everyone gets the newer answer", async () => {
    const early = cachedGet(URL);
    invalidate();
    const late = cachedGet(URL);
    expect(answers).toHaveLength(2);

    answers[0]("old");
    answers[1]("new");

    expect(await late).toBe("new");
    expect(await early).toBe("new");
    expect(peekGet(URL)).toBe("new");
  });

  it("does not keep an old answer that comes last", async () => {
    const early = cachedGet(URL);
    invalidate();
    const late = cachedGet(URL);
    answers[1]("new");
    await late;
    answers[0]("old");

    expect(await early).toBe("new");
    expect(peekGet(URL)).toBe("new");
  });
});

it("shares one request between readers when nothing was invalidated", async () => {
  const both = [cachedGet(URL), cachedGet(URL)];
  expect(answers).toHaveLength(1);
  answers[0]("list");
  expect(await Promise.all(both)).toEqual(["list", "list"]);
});
