import { describe, expect, it } from "vitest";
import {
  documentSizeRefusal,
  documentsNotice,
  documentsRefusal,
  fileSizeRefusal,
  FREE_LIMITS,
  limitRefusalIn,
  requestsRefusal,
  storageNotice,
  storageRefusal,
} from "../src/limits";

// Every sentence said about a free limit, as a person or their agent reads it.

const MB = 1024 * 1024;

describe("what a limit says", () => {
  it("tells an owner what they have, what they can do, and that nothing is lost", () => {
    expect(documentsRefusal(200).error).toBe(
      "You have 200 documents, and the limit is 200. To add more, move some to the trash or see our plans at https://markbase.so/pricing. Everything already there keeps working."
    );
    expect(storageRefusal(498.7 * MB).error).toBe(
      "There's no room for this file: 498 MB of your 500 MB for images and files is used. Upload a smaller one or see our plans at https://markbase.so/pricing. Everything already there keeps working."
    );
  });

  it("tells a teammate that it is the vault's owner who is full", () => {
    expect(documentsRefusal(390, false).error).toMatch(/^This vault's owner has 390 documents, and the limit is 200/);
    expect(storageRefusal(500 * MB, false).error).toContain("500 MB of their 500 MB");
  });

  it("says how big one thing is and how big it may be", () => {
    expect(documentSizeRefusal(122_000).error).toBe("The document would be 122,000 characters long. One document can hold up to 100,000. Split it into smaller ones.");
    expect(fileSizeRefusal({ name: "clip.mp4", bytes: 13.2 * MB }).error).toBe("clip.mp4 is 14 MB. One file can be up to 10 MB.");
  });

  it("says when to try again", () => {
    expect(requestsRefusal(180, 23).error).toBe("This API key has made 180 requests in a minute, which is the limit. Try again in 23 seconds.");
    expect(requestsRefusal(180, 1).error).toContain("in 1 second.");
  });

  it("warns from 80% on, and not before", () => {
    expect(documentsNotice(FREE_LIMITS.documents * 0.8 - 1)).toBeNull();
    expect(documentsNotice(160)).toBe("You have 160 of 200 documents. To go past that, see our plans at https://markbase.so/pricing.");
    expect(storageNotice(399 * MB)).toBeNull();
    expect(storageNotice(400 * MB)).toBe("You have used 400 MB of 500 MB for images and files. To go past that, see our plans at https://markbase.so/pricing.");
  });
});

describe("limitRefusalIn", () => {
  it("reads back what the API answered, and nothing else", () => {
    expect(limitRefusalIn({ ...documentsRefusal(200) })).toEqual(documentsRefusal(200));
    for (const other of [null, undefined, {}, { error: "Vault not found" }, { ...documentsRefusal(200), code: "busy" as "limit" }, { ...documentsRefusal(200), limit: "toes" as "requests" }]) {
      expect(limitRefusalIn(other)).toBeNull();
    }
  });
});
