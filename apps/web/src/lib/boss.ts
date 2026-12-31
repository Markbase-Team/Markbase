import { turfUnfit } from "@markbase/shared/docs";

// "What kind of AI boss are you?": a badge people get from their own AI and
// share. The whole result is in the link (their AI writes /boss?type=mixed&…,
// and the page turns it into a short one: boss-code.ts), so there
// is no account and nothing is stored. Everything in it is one of the choices
// below or a number, but for the two quotes: those are people's own words on
// this site, so `quoteOf` keeps them short and refuses what is not fit to show.

/** Who made it, as an AI's answer says it in text. Badges and pictures say it too, with the logo before the name. */
const POWERED_BY = "Powered by Markbase";

export const BOSS_TYPES = {
  micro: { name: "The Micromanager", color: "#ff7a5c", me: "Just one more rule.", ai: "That’s rule 48.", means: "rules for everything" },
  mixed: { name: "The Mixed Signaler", color: "#ffd52e", me: "Keep it short. Add detail.", ai: "Which one?", means: "asks for opposite things" },
  vibes: { name: "The Vibes Boss", color: "#c4a2ff", me: "Make it pop.", ai: "Make what pop?", means: '"just make it good"' },
  old: { name: "The Time Traveler", color: "#7fd6d0", me: "Just follow the plan.", ai: "The one from 2023?", means: "still working from old information" },
  ghost: { name: "The Ghost", color: "#b9c9ff", me: "Fix it.", ai: "Fix what? Hello?", means: "gives almost no instructions" },
  dream: { name: "The Dream Boss", color: "#ffc36b", me: "Here’s the goal and why.", ai: "Best boss ever.", means: "clear, consistent and up to date" },
} as const;
export type BossType = keyof typeof BOSS_TYPES;


/**
 * What gives each type away: the reasons a badge shows. Their AI picks the
 * ones it has really seen, and tells them the example in the chat, where it
 * stays: the link carries only which of these it was.
 */
export const BOSS_SIGNS = {
  micro: {
    "step-by-step": "I explain every tiny step",
    "always-never": "I say “always” and “never” a lot",
    "small-fixes": "I keep sending back tiny fixes",
    "checks-in": "I have to approve everything",
  },
  mixed: {
    "short-but-detailed": "I ask for short and detailed at once",
    "new-direction": "I change my mind halfway",
    "docs-disagree": "My notes say opposite things",
    "ask-dont-ask": "I say “just do it”, then “ask me first”",
  },
  vibes: {
    "make-it-better": "I say “make it better” but not how",
    "know-it-when": "I only know what I want when I see it",
    "no-example": "I rarely show an example",
    "trusts-gut": "I go with my gut",
  },
  old: {
    "old-files": "I give my AI old files",
    "past-plans": "I mention plans we already dropped",
    "same-fix": "I correct the same old fact every time",
    "never-tidies": "I never delete old instructions",
  },
  ghost: {
    "one-liners": "I send one line and disappear",
    "no-context": "I don’t explain the background",
    "no-feedback": "I never say if the answer was good",
    "no-rules": "I never wrote any instructions",
  },
  dream: {
    "clear-ask": "I say exactly what I want",
    "gives-why": "I explain why it matters",
    "useful-feedback": "I say what to fix, and how",
    "keeps-current": "I keep my instructions up to date",
  },
} as const satisfies Record<BossType, Record<string, string>>;

/** The longer read under the badge: what the type means, what it is good at, and what to try. */
export const BOSS_DETAILS: Record<BossType, { about: string; strength: string; tryThis: string }> = {
  micro: {
    about: "You tell your AI how to do every part of the job, not just what you want at the end.",
    strength: "Your work is consistent, and few surprises get past you.",
    tryThis: "Give the goal and your three rules that matter most. Let the AI choose the rest.",
  },
  mixed: {
    about: "Your instructions pull in two directions, so your AI has to pick one and hope.",
    strength: "You see more than one side of a problem.",
    tryThis: "When you change your mind, say which instruction no longer counts.",
  },
  vibes: {
    about: "You know the feeling you want, but your AI only gets the feeling, not the plan.",
    strength: "You have taste, you move fast, and you leave room for good surprises.",
    tryThis: "Show one example you love and say what you love about it.",
  },
  old: {
    about: "Your AI follows notes that were right once and have since changed.",
    strength: "You write things down, which most people never do.",
    tryThis: "Fix the old note itself, not just the answer that came from it.",
  },
  ghost: {
    about: "You hand over the task with few details, and your AI fills in the gaps.",
    strength: "You trust your AI and don’t hover.",
    tryThis: "Add two lines: who it is for, and what a finished job looks like.",
  },
  dream: {
    about: "Your AI knows what you want, why you want it, and when it got it right.",
    strength: "You get good work with less back and forth.",
    tryThis: "Write down what works, so your next AI starts there too.",
  },
};

/**
 * What a boss got done with their agents, as their AI counted it. Whoever sees
 * a badge may never have written code or heard of Markbase, so each says what
 * it is in plain words, and the ones anybody knows come first: a picture has
 * room for three (`SHOWN_IN_PICTURE`).
 */
export const ACHIEVEMENTS = {
  sessions: "chats",
  agents: "agents",
  written: "documents",
  skills: "skills taught",
  prs: "pull requests",
  commits: "code changes",
} as const;
export const SHOWN_IN_PICTURE = 3;

type Count = keyof typeof ACHIEVEMENTS;
const COUNT_KEYS = Object.keys(ACHIEVEMENTS) as Count[];

/** The numbers this badge has, ready to show. */
export const bossNumbers = ({ counts }: BossResult) =>
  COUNT_KEYS.flatMap((key) => (counts[key] === undefined ? [] : [{ key, label: ACHIEVEMENTS[key], value: counts[key].toLocaleString("en-US") }]));

export type BossResult = {
  type: BossType;
  /** Up to three of the type's own signs. */
  why?: readonly string[];
  /** What they really said to their AI, and what it answers. Without it the badge has its type's own two lines. */
  quotes?: { me: string; ai: string };
  counts: Partial<Record<Count, number>>;
};

export type BossParams = Record<string, string | string[] | undefined>;

const oneOf = <T extends object>(choices: T, value: unknown): keyof T | undefined =>
  typeof value === "string" && Object.hasOwn(choices, value) ? (value as keyof T) : undefined;

/** Room for a quote, in Latin letters: a Chinese one is as wide as two. */
const QUOTE_ROOM = 64;
const roomOf = (char: string) => (/[\u1100-\uffdc]|[\u{1f000}-\u{3ffff}]/u.test(char) ? 2 : 1);

/** Someone's words as a badge shows them, or undefined when there are none or they are not fit for everyone to read. */
export function quoteOf(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const words = value.slice(0, 400).normalize("NFC").replace(/[\p{C}\s]+/gu, " ").trim().replace(/^["“”'‘’「」]+|["“”'‘’「」]+$/gu, "").trim();
  // A long number is a phone, an account or a card.
  if (!words || turfUnfit(words) || /\d[\d\s().-]{5,}\d/.test(words)) return undefined;
  let room = QUOTE_ROOM;
  const kept = Array.from(words);
  const cut = kept.findIndex((char) => (room -= roomOf(char)) < 0);
  return cut < 0 ? words : `${kept.slice(0, cut - 1).join("").replace(/\s+\S*$/, "").trimEnd()}…`;
}

/** The two lines on a badge: the person's own, or else their type's. */
export const bossTalk = ({ type, quotes }: BossResult) => quotes ?? { me: BOSS_TYPES[type].me, ai: BOSS_TYPES[type].ai };

/** The badge a link describes, or null when it names no boss. Anything else unknown is left out. */
export function readBoss(params: BossParams): BossResult | null {
  const type = oneOf(BOSS_TYPES, params.type);
  if (!type) return null;
  const counts: BossResult["counts"] = {};
  for (const key of COUNT_KEYS) {
    const value = params[key];
    if (typeof value === "string" && /^\d{1,6}$/.test(value)) counts[key] = Number(value);
  }
  const signs = typeof params.why === "string" ? [...new Set(params.why.split(","))] : [];
  const why = signs.filter((sign) => oneOf(BOSS_SIGNS[type], sign)).slice(0, 3);
  const me = quoteOf(params.me);
  const ai = quoteOf(params.ai);
  return { type, ...(why.length ? { why } : {}), ...(me && ai ? { quotes: { me, ai } } : {}), counts };
}

/** The reasons on this badge, in words. */
export const bossReasons = ({ type, why = [] }: BossResult) =>
  why.map((key) => ({ key, words: (BOSS_SIGNS[type] as Record<string, string>)[key] }));

/** The long form of a badge's link, which an AI can write. Opening it leads to the short one (boss-code.ts). */
export function bossLongPath(result: BossResult): string {
  const query = new URLSearchParams({ type: result.type });
  if (result.quotes) {
    query.set("me", result.quotes.me);
    query.set("ai", result.quotes.ai);
  }
  if (result.why?.length) query.set("why", result.why.join(","));
  for (const key of COUNT_KEYS) if (result.counts[key] !== undefined) query.set(key, String(result.counts[key]));
  // A comma is fine in a query, and a link people read is better without %2C.
  return `/boss?${query.toString().replaceAll("%2C", ",")}`;
}

/** The badge as a picture: a wide card for link previews, a tall one for a feed, or one that fills a Story. */
export const bossImage = (result: BossResult, shape: "card" | "post" | "story") => `${bossLongPath(result).replace("?", "/image?")}&shape=${shape}`;

const choices = (list: Record<string, string>) =>
  Object.entries(list).map(([key, words]) => `${key} (${words})`).join(", ");

/** An address without its scheme, as people read and type it. */
const plain = (site: string) => site.replace(/^https?:\/\//, "");

/** The one line that does the same as the prompt, for an AI that can open a web page. */
export const shortBossPrompt = (site: string) => `Read ${plain(site)}/boss/prompt and tell me what kind of AI boss I am.`;

/** What a person pastes into their own AI. Its last step is the link to their badge. */
export function bossPrompt(site: string): string {
  return `What kind of AI boss am I?

Judge how I manage you. Use only what you can really see: my instructions, your saved memory about me, our past chats and any files in this project. Don't change anything.

Answer in the language I usually use with you.

If you can't see enough, don't guess. Ask me these three questions, one at a time, then judge my answers:
1. Paste the last thing you asked an AI to do.
2. What do you do when the answer is wrong?
3. What do you keep having to repeat?

Pick the one type that fits best. Then pick two or three of its signs, only ones you have really seen:
${(Object.keys(BOSS_TYPES) as BossType[]).map((key) => `- ${key} = ${BOSS_TYPES[key].name}: ${BOSS_TYPES[key].means}. Signs: ${choices(BOSS_SIGNS[key])}`).join("\n")}

Then pick our two quotes. They are the best part of my badge:
- me = something I really said to you that shows my type, word for word, 10 words at most
- ai = your funny answer to it, 10 words at most
Everyone will see both, so choose words with no names, no links and nothing private. If you can't see my real words, leave both out. Never make up a quote.

Then count my achievements. Use only numbers you can really count, from logs, session history, git, files or connected tools. Never estimate. Leave out any you can't count, and say what period they cover:
${Object.entries(ACHIEVEMENTS).map(([key, words]) => `- ${key} = ${words}`).join("\n")}
Here sessions are our chats, agents are the ones I ran, and written is documents we wrote.

Reply with:
- My type, as a big title
- My achievements, as a short list with the numbers big and bold
- Our two quotes, as "Me:" and "My AI:"
- Why I am this type: each sign you picked, with a real example of something I did or wrote. If you have no example, drop that sign. Write each sign in words, in my language: the codes, such as make-it-better, are only for the link
- What this type is good at, and the runner-up type I nearly was
- One tip for working better with you
- "Get your badge link from Markbase:" and then the link below, filled in. Opening it sends my result to Markbase, which makes my own short link to share. Use only the words before "=" and "(" above. In the quotes, write + for each space and leave out quotation marks, &, # and %. Add each achievement you counted as a plain number, and drop what you don't have:
${site}/boss?type=TYPE&me=MY+WORDS&ai=YOUR+ANSWER&why=SIGN,SIGN&sessions=N&agents=N&prs=N&commits=N&written=N&skills=N
- Last line, exactly: ${POWERED_BY} · ${plain(site)}/boss

Tease how I work, never who I am. Leave out names, employers, health, money and anything private. My examples stay in this chat: only the two quotes go in the link. Put nothing else in the link.`;
}
