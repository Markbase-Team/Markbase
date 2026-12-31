import { describe, expect, it } from "vitest";
import { bossPost, BOSS_TYPES, ACHIEVEMENTS, BOSS_COUNTS, BOSS_SIGNS, bossReasons, bossImage, bossNumbers, bossLongPath, bossPrompt, bossRarity, bossTalk, RARITIES, type BossType, quoteOf, readBoss, shortBossPrompt } from "@/lib/boss";
import { badgeOfCode, bossCode, bossPath } from "@/lib/boss-code";
import { CHAT_AIS, CODING_AGENTS } from "@/lib/boss-agents";

const params = (path: string) => Object.fromEntries(new URL(path, "https://markbase.so").searchParams);

describe("a badge's link", () => {
  it("reads back what it was made from", () => {
    const result = { type: "changer", counts: { sessions: 412, agents: 7, prs: 96, written: 58 } } as const;
    expect(readBoss(params(bossLongPath(result)))).toEqual(result);
  });

  it("shows nothing it does not know", () => {
    expect(readBoss({})).toBeNull();
    expect(readBoss({ type: "<b>rude</b>" })).toBeNull();
    expect(readBoss({ type: "constructor" })).toBeNull();
    expect(readBoss({ type: ["changer", "asap"] })).toBeNull();
    const result = readBoss({ type: "changer", sessions: "-1", agents: "9e9", clashes: "8", note: "hi" });
    expect(result).toEqual({ type: "changer", counts: {} });
  });
});

it("the prompt offers every choice the link understands, and this site's address", () => {
  const prompt = bossPrompt("https://docs.example.com");
  for (const key of Object.keys(BOSS_TYPES)) expect(prompt).toContain(`- ${key} = `);
  for (const counts of Object.values(BOSS_COUNTS))
    for (const [key, { many }] of Object.entries(counts)) expect(prompt).toContain(`${key} = ${many} (`);
  expect(prompt).toContain("&sessions=N");
  expect(prompt).toContain("https://docs.example.com/boss?type=");
  expect(prompt).toContain("Powered by Markbase · docs.example.com/boss");
});

it("gives the reasons of its own type, three at most", () => {
  const result = readBoss({ type: "changer", why: "last-change,step-by-step,<b>hi</b>,last-change,constructor" })!;
  expect(bossReasons(result)).toEqual([{ key: "last-change", words: "I never stop at the last change" }]);
  expect(bossLongPath(result)).toBe("/boss?type=changer&why=last-change");
  expect(readBoss({ type: "changer", why: Object.keys(BOSS_SIGNS.changer).join(",") })!.why).toHaveLength(3);
  for (const signs of Object.values(BOSS_SIGNS))
    for (const key of Object.keys(signs)) expect(bossPrompt("https://markbase.so")).toContain(`${key} (`);
});

it("the short line sends an AI to the prompt", () => {
  expect(shortBossPrompt("https://markbase.so")).toMatch(/^Read markbase\.so\/boss\/prompt, .* write my badge link/);
});

it("shows only the achievements that were counted, and none as zero", () => {
  const result = readBoss({ type: "dream", sessions: "1240", prs: "96", agents: "about 5" })!;
  expect(bossNumbers(result).map((n) => `${n.value} ${n.label}`)).toEqual(["1,240 chats", "96 pull requests"]);
  expect(bossImage(result, "story")).toMatch(/&shape=story$/);
  expect(bossImage(result, "post")).toBe("/boss/image?type=dream&sessions=1240&prs=96&shape=post");
});

it("puts the type's own numbers first, and says one as one", () => {
  const result = readBoss({ type: "typo", sessions: "1", agents: "3", typos: "41", halves: "1", uturns: "6" })!;
  expect(bossNumbers(result).map((n) => `${n.value} ${n.label}`)).toEqual(["41 typos forgiven", "1 half sentence finished", "1 chat", "3 agents"]);
});

it("keeps a type's own numbers apart from those any type can have", () => {
  for (const counts of Object.values(BOSS_COUNTS))
    for (const key of Object.keys(counts)) expect(Object.keys(ACHIEVEMENTS).concat("type", "me", "ai", "why", "shape")).not.toContain(key);
});

it("names each AI once, and opens it over https", () => {
  const names = [...CHAT_AIS.map((ai) => ai.name), ...CODING_AGENTS];
  expect(new Set(names).size).toBe(names.length);
  for (const { href } of CHAT_AIS) expect(new URL(href).protocol).toBe("https:");
});

describe("the short link Markbase makes", () => {
  const full = {
    type: "changer", why: ["new-direction", "last-change"],
    counts: { sessions: 1412, agents: 7, prs: 96, commits: 830, written: 58, skills: 12 },
  } as const;
  const badges = [
    full,
    { type: "ghost", counts: {} },
    { type: "dream", counts: { sessions: 0, commits: 999_999 } },
    { type: "credit", counts: { ghosted: 58, thanks: 0, sessions: 412 } },
    { type: "typo", counts: { typos: 41, halves: 7, agents: 3 } },
  ] as const;

  it.each(badges)("opens the same $type badge", (badge) => {
    expect(badgeOfCode(bossCode(badge))).toEqual(badge);
  });

  it("keeps the links people have already shared", () => {
    expect(bossCode(full)).toBe("AQM_hAsHOgxgvgY");
    expect(bossPath({ type: "ghost", counts: {} })).toBe("/boss/BAAA");
    // A number any type can have would shift every type's own.
    expect(Object.keys(ACHIEVEMENTS)).toEqual(["sessions", "agents", "written", "skills", "prs", "commits"]);
    expect(bossPath({ type: "typo", counts: { typos: 41, halves: 7, sessions: 412 } })).toBe("/boss/BgDBAZwDKQc");
  });

  it("opens nothing for a code it did not make", () => {
    const code = bossCode(full);
    for (const bad of ["", "prompt", "image", "x", code.slice(0, -2), `${code}AA`, "_".repeat(20), "A".repeat(200), "<script>"])
      expect(badgeOfCode(bad)).toBeNull();
  });
});

it("gives every type a rarity, and never as a count of people", () => {
  const types = Object.keys(BOSS_TYPES) as BossType[];
  expect(new Set(types.map((type) => bossRarity(type).name))).toEqual(new Set(RARITIES));
  expect(bossRarity("dream")).toMatchObject({ stars: 5, words: "Legendary · 0.1%" });
  expect(types.reduce((sum, type) => sum + bossRarity(type).percent, 0)).toBeCloseTo(100);
  const prompt = bossPrompt("https://markbase.so");
  for (const type of types) expect(prompt).toContain(`${BOSS_TYPES[type].name} (${bossRarity(type).words}): `);
  expect(prompt).toContain("never call it a share of people");
});

describe("the two quotes", () => {
  const said = { type: "vibes", me: "improve", ai: "我交了三段，才知道她要的是一段。" };

  it("shows what they really said, in any language, through both links", () => {
    const result = readBoss(said)!;
    expect(bossTalk(result)).toEqual({ me: said.me, ai: said.ai });
    expect(readBoss(params(bossLongPath(result)))).toEqual(result);
    expect(badgeOfCode(bossCode(result))).toEqual(result);
    expect(readBoss(params("/boss?type=vibes&me=make+it+pop&ai=make+what+pop?"))!.quotes).toEqual({ me: "make it pop", ai: "make what pop?" });
  });

  it("falls back to the type's own lines unless there are two", () => {
    expect(readBoss({ type: "vibes", me: "improve" })!.quotes).toBeUndefined();
    expect(bossTalk(readBoss({ type: "vibes", me: "improve" })!).me).toBe(BOSS_TYPES.vibes.me);
  });

  it("refuses what is not fit for everyone, in a link or a code", () => {
    for (const bad of ["", "  ", "see evil.com", "mail ann@example.com", "you shit", "call 415 555 0134", 7, ["a"]]) expect(quoteOf(bad)).toBeUndefined();
    expect(badgeOfCode(bossCode({ type: "vibes", quotes: { me: "see evil.com", ai: "ok" }, counts: {} }))).toBeNull();
  });

  it("cuts a long one between words, and leaves a cut one alone", () => {
    const cut = quoteOf("“please make this much better and also shorter and also longer than it was before”")!;
    expect(cut).toMatch(/^please make this .*\w…$/);
    expect(cut.length).toBeLessThanOrEqual(64);
    expect(quoteOf(cut)).toBe(cut);
    const chinese = quoteOf("改".repeat(60))!;
    expect(quoteOf(chinese)).toBe(chinese);
  });
});

describe("the post that goes with a badge", () => {
  const link = `https://markbase.so/boss/${"a".repeat(120)}`;
  const quotes = { me: "What kind of AI boss am I?", ai: "I wrote eighteen drafts. She sent a quiz." };

  it("gives each part a line, and the link its own", () => {
    expect(bossPost({ type: "ghost", quotes, counts: {} }, link)).toBe(
      `I'm The Ghost (Uncommon · 14%).\n\nMe: “${quotes.me}”\nMy AI: “${quotes.ai}”\n\nWhat kind of AI boss are you? Get yours:\n${link}`,
    );
  });

  it("fits on X with the longest quotes, a link counting 23 there", () => {
    const long = { me: "m".repeat(64), ai: "a".repeat(64) };
    const post = bossPost({ type: "ghost", quotes: long, counts: {} }, link);
    expect(post.length - link.length + 23).toBeLessThanOrEqual(280);
  });
});

it("asks for three numbers from whatever chats an AI can open, never a guess", () => {
  const prompt = bossPrompt("https://markbase.so");
  expect(prompt).toContain("always give me three");
  expect(prompt).toContain("even if this is the only one");
  expect(prompt).toContain("Never estimate");
  for (const counts of Object.values(BOSS_COUNTS)) expect(Object.keys(counts)).toHaveLength(3);
});

it("asks for two quotes that a stranger gets without the chat", () => {
  const prompt = bossPrompt("https://markbase.so");
  expect(prompt).toContain("the joke has to work on them alone");
  expect(prompt).toContain(`"${BOSS_TYPES.typo.me}" "${BOSS_TYPES.typo.ai}"`);
});

it("opens a badge that was made with one number", () => {
  expect(badgeOfCode("BgBADg")).toEqual({ type: "typo", counts: { typos: 14 } });
});
