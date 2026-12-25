import { describe, expect, it } from "vitest";
import { searchVault, searchWords } from "../src/server/search-vault";

describe("the words of a search", () => {
  it.each([
    ["The trial is 14 days.", ["the", "trial", "is", "14", "days"]],
    ["Who runs k3s-prod at 10.0.0.1/24?", ["who", "runs", "k3s-prod", "at", "10.0.0.1/24"]],
    ["trial, TRIAL (trial)", ["trial"]],
    // No spaces: three characters at a time, or the word when it is short.
    ["k3s\u9ed8\u8ba4\u7aef\u53e3 \u5468\u62a5", ["k3s", "\u9ed8\u8ba4\u7aef", "\u8ba4\u7aef\u53e3", "\u5468\u62a5"]],
    ["a ? !", []],
  ])("%s", (text, words) => {
    expect(searchWords(text)).toEqual(words);
  });

  it("are not more than a search can take", () => {
    expect(searchWords(Array.from({ length: 90 }, (_, i) => `word${i}`).join(" "))).toHaveLength(24);
  });

  it("may be none, which finds nothing", async () => {
    expect(await searchVault("v", [], { dream: null, skip: 0, most: 5 })).toEqual([]);
  });
});
