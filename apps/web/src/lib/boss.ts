// "What kind of AI boss are you?": a badge people get from their own AI and
// share. The whole result is in the link (their AI writes /boss?type=mixed&…,
// and the page turns it into a short one: boss-code.ts), so there is no account and nothing is stored. Every part of the link is one
// of the choices below or a number: a link can never put words of its own on
// this site, or carry something private into a post.

/** Who made it, as an AI's answer says it in text. Badges and pictures say it too, with the logo before the name. */
const POWERED_BY = "Powered by Markbase";

export const BOSS_TYPES = {
  micro: { name: "The Micromanager", color: "#ff7a5c", joke: "So many rules. Your AI asks permission to blink.", means: "rules for everything" },
  mixed: { name: "The Mixed Signaler", color: "#ffd52e", joke: "Your AI does exactly what you say. That is the problem.", means: "asks for opposite things" },
  vibes: { name: "The Vibes Boss", color: "#c4a2ff", joke: "“Make it good.” Your AI nodded. It has no idea.", means: '"just make it good"' },
  old: { name: "The Time Traveler", color: "#7fd6d0", joke: "Your AI is working very hard, in the wrong year.", means: "still working from old information" },
  ghost: { name: "The Ghost", color: "#b9c9ff", joke: "“Figure it out,” you said, and left the building.", means: "gives almost no instructions" },
  dream: { name: "The Dream Boss", color: "#ffc36b", joke: "Clear, calm and up to date. Your AI told its friends about you.", means: "clear, consistent and up to date" },
} as const;
export type BossType = keyof typeof BOSS_TYPES;

/**
 * What gives each type away: the reasons a badge shows. Their AI picks the
 * ones it has really seen, and tells them the example in the chat, where it
 * stays: the link carries only which of these it was.
 */
export const BOSS_SIGNS = {
  micro: {
    "step-by-step": "Spells out every single step",
    "always-never": "Loves the words “always” and “never”",
    "small-fixes": "Sends back tiny corrections",
    "checks-in": "Wants to approve everything",
  },
  mixed: {
    "short-but-detailed": "Asks for short and detailed at once",
    "new-direction": "Changes direction halfway through",
    "docs-disagree": "Has documents that disagree",
    "ask-dont-ask": "Says “just do it”, then “ask me first”",
  },
  vibes: {
    "make-it-better": "Says “make it better”, not how",
    "know-it-when": "Knows what they want when they see it",
    "no-example": "Rarely shows an example",
    "trusts-gut": "Decides by feel, and quickly",
  },
  old: {
    "old-files": "Works from old files",
    "past-plans": "Still mentions plans that changed",
    "same-fix": "Fixes the same old fact again and again",
    "never-tidies": "Never clears out old instructions",
  },
  ghost: {
    "one-liners": "Sends one line and disappears",
    "no-context": "Leaves the AI to guess the context",
    "no-feedback": "Never says if it was right",
    "no-rules": "Has written down no instructions",
  },
  dream: {
    "clear-ask": "Says exactly what done looks like",
    "gives-why": "Explains the reason behind the task",
    "useful-feedback": "Gives feedback the AI can use",
    "keeps-current": "Keeps instructions up to date",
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

export const BEST_HABITS = {
  goals: "Says what done looks like",
  examples: "Shows an example",
  context: "Explains the why",
  feedback: "Says what went wrong",
  trust: "Lets the AI get on with it",
  polite: "Says please and thank you",
} as const;

export const WORST_HABITS = {
  "changes-mind": "Changes the plan halfway",
  repeats: "Repeats the same correction",
  vague: "Says “make it better”",
  "no-context": "Forgets to share the context",
  rules: "Has a rule for everything",
  "old-info": "Hands over old information",
} as const;

/** What a boss got done with their agents, as their AI counted it: the brag on the badge. */
export const ACHIEVEMENTS = {
  sessions: "sessions opened",
  agents: "agents managed",
  prs: "PRs opened",
  commits: "commits made",
  written: "documents written",
  skills: "skills built",
} as const;

/** What a badge made from a vault counts. */
const VAULT_COUNTS = { documents: "documents", clashes: "clashes", outdated: "outdated", fixed: "fixed" } as const;

/** Every number a badge can show, with its label, in the order they stand. */
export const BOSS_COUNTS = { ...ACHIEVEMENTS, ...VAULT_COUNTS } as const;
type Count = keyof typeof BOSS_COUNTS;
const COUNT_KEYS = Object.keys(BOSS_COUNTS) as Count[];

/** The numbers this badge has, ready to show. */
export const bossNumbers = ({ counts }: BossResult) =>
  COUNT_KEYS.flatMap((key) => (counts[key] === undefined ? [] : [{ key, label: BOSS_COUNTS[key], value: counts[key].toLocaleString("en-US") }]));

export type BossResult = {
  type: BossType;
  /** Up to three of the type's own signs. */
  why?: readonly string[];
  best?: keyof typeof BEST_HABITS;
  worst?: keyof typeof WORST_HABITS;
  counts: Partial<Record<Count, number>>;
};

export type BossParams = Record<string, string | string[] | undefined>;

const oneOf = <T extends object>(choices: T, value: unknown): keyof T | undefined =>
  typeof value === "string" && Object.hasOwn(choices, value) ? (value as keyof T) : undefined;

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
  return { type, ...(why.length ? { why } : {}), best: oneOf(BEST_HABITS, params.best), worst: oneOf(WORST_HABITS, params.worst), counts };
}

/** The reasons on this badge, in words. */
export const bossReasons = ({ type, why = [] }: BossResult) =>
  why.map((key) => ({ key, words: (BOSS_SIGNS[type] as Record<string, string>)[key] }));

/** The long form of a badge's link, which an AI can write. Opening it leads to the short one (boss-code.ts). */
export function bossLongPath(result: BossResult): string {
  const query = new URLSearchParams({ type: result.type });
  if (result.why?.length) query.set("why", result.why.join(","));
  if (result.best) query.set("best", result.best);
  if (result.worst) query.set("worst", result.worst);
  for (const key of COUNT_KEYS) if (result.counts[key] !== undefined) query.set(key, String(result.counts[key]));
  // A comma is fine in a query, and a link people read is better without %2C.
  return `/boss?${query.toString().replaceAll("%2C", ",")}`;
}

/** The line under the name: with the number in it, where the badge has one. */
export function bossJoke({ type, counts }: BossResult): string {
  const { clashes, outdated } = counts;
  if (type === "mixed" && clashes)
    return `${clashes} ${clashes === 1 ? "argument" : "arguments"} between your own documents. Your agent just nods.`;
  if (type === "old" && outdated)
    return `${outdated} old ${outdated === 1 ? "note" : "notes"} still giving orders. Your agent is working in the wrong year.`;
  return BOSS_TYPES[type].joke;
}

/** The badge as a picture: a wide card for link previews, or a tall one to save and post. */
export const bossImage = (result: BossResult, shape: "card" | "post") => `${bossLongPath(result).replace("?", "/image?")}&shape=${shape}`;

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

Then pick my best habit: ${choices(BEST_HABITS)}.
And my worst habit: ${choices(WORST_HABITS)}.

Then count my achievements. Use only numbers you can really count, from logs, session history, git, files or connected tools. Never estimate. Leave out any you can't count, and say what period they cover:
${Object.entries(ACHIEVEMENTS).map(([key, words]) => `- ${key} = ${words}`).join("\n")}

Reply with:
- My type, as a big title
- My achievements, as a short list with the numbers big and bold
- One funny line, from you, about working for me
- Why I am this type: each sign you picked, with a real example of something I did or wrote. If you have no example, drop that sign
- What this type is good at, and the runner-up type I nearly was
- One tip for working better with you
- "Get your badge link from Markbase:" and then the link below, filled in. Opening it sends my result to Markbase, which makes my own short link to share. Use only the words before "=" and "(" above. Add each achievement you counted as a plain number, and drop the rest:
${site}/boss?type=TYPE&why=SIGN,SIGN&best=BEST&worst=WORST&sessions=N&agents=N&prs=N&commits=N&written=N&skills=N
- Last line, exactly: ${POWERED_BY} · ${plain(site)}/boss

Tease how I work, never who I am. Leave out names, employers, health, money and anything private. My examples stay in this chat. Put nothing else in the link.`;
}
