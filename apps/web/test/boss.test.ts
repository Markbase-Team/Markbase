import { describe, expect, it } from "vitest";
import { BEST_HABITS, BOSS_TYPES, WORST_HABITS, ACHIEVEMENTS, BOSS_SIGNS, bossReasons, bossImage, bossJoke, bossNumbers, bossPath, bossPrompt, readBoss, shortBossPrompt } from "@/lib/boss";

const params = (path: string) => Object.fromEntries(new URL(path, "https://markbase.so").searchParams);

describe("a badge's link", () => {
  it("reads back what it was made from", () => {
    const result = { type: "mixed", best: "goals", worst: "repeats", counts: { documents: 39, clashes: 8, outdated: 4, fixed: 8 } } as const;
    expect(readBoss(params(bossPath(result)))).toEqual(result);
  });

  it("shows nothing it does not know", () => {
    expect(readBoss({})).toBeNull();
    expect(readBoss({ type: "<b>rude</b>" })).toBeNull();
    expect(readBoss({ type: "constructor" })).toBeNull();
    expect(readBoss({ type: ["mixed", "old"] })).toBeNull();
    const result = readBoss({ type: "mixed", best: "my name is Ann", worst: "toString", clashes: "-1", outdated: "9e9", note: "hi" });
    expect(result).toEqual({ type: "mixed", best: undefined, worst: undefined, counts: {} });
  });

  it("puts the number in the joke when there is one", () => {
    expect(bossJoke({ type: "mixed", counts: { clashes: 8 } })).toBe("8 arguments between your own documents. Your agent just nods.");
    expect(bossJoke({ type: "mixed", counts: { clashes: 1 } })).toContain("1 argument between");
    expect(bossJoke({ type: "mixed", counts: {} })).toBe(BOSS_TYPES.mixed.joke);
  });
});

it("the prompt offers every choice the link understands, and this site's address", () => {
  const prompt = bossPrompt("https://docs.example.com");
  for (const key of Object.keys(BOSS_TYPES)) expect(prompt).toContain(`- ${key} = `);
  for (const key of [...Object.keys(BEST_HABITS), ...Object.keys(WORST_HABITS)]) expect(prompt).toContain(`${key} (`);
  for (const key of Object.keys(ACHIEVEMENTS)) expect(prompt).toContain(`&${key}=N`);
  expect(prompt).toContain("https://docs.example.com/boss?type=");
  expect(prompt).toContain("Powered by Markbase · docs.example.com/boss");
});

it("gives the reasons of its own type, three at most", () => {
  const result = readBoss({ type: "mixed", why: "docs-disagree,step-by-step,<b>hi</b>,docs-disagree,constructor" })!;
  expect(bossReasons(result)).toEqual([{ key: "docs-disagree", words: "Has documents that disagree" }]);
  expect(bossPath(result)).toBe("/boss?type=mixed&why=docs-disagree");
  expect(readBoss({ type: "mixed", why: Object.keys(BOSS_SIGNS.mixed).join(",") })!.why).toHaveLength(3);
  for (const signs of Object.values(BOSS_SIGNS))
    for (const key of Object.keys(signs)) expect(bossPrompt("https://markbase.so")).toContain(`${key} (`);
});

it("the short line sends an AI to the prompt", () => {
  expect(shortBossPrompt("https://markbase.so")).toBe("Read markbase.so/boss/prompt and tell me what kind of AI boss I am.");
});

it("shows only the achievements that were counted, and none as zero", () => {
  const result = readBoss({ type: "dream", sessions: "1240", prs: "96", agents: "about 5" })!;
  expect(bossNumbers(result).map((n) => `${n.value} ${n.label}`)).toEqual(["1,240 sessions opened", "96 PRs opened"]);
  expect(bossImage(result, "post")).toBe("/boss/image?type=dream&sessions=1240&prs=96&shape=post");
});
