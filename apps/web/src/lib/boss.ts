// "What kind of AI boss are you?": a badge people get from their own AI and
// share. The whole result is in the link (/boss?type=mixed&best=…&worst=…),
// so there is no account and nothing is stored. Every part of the link is one
// of the choices below or a number: a link can never put words of its own on
// this site, or carry something private into a post.

export const BOSS_TYPES = {
  micro: { name: "The Micromanager", color: "#ff7a5c", joke: "So many rules. Your AI asks permission to blink.", means: "rules for everything" },
  mixed: { name: "The Mixed Signaler", color: "#ffd52e", joke: "Your AI does exactly what you say. That is the problem.", means: "asks for opposite things" },
  vibes: { name: "The Vibes Boss", color: "#c4a2ff", joke: "“Make it good.” Your AI nodded. It has no idea.", means: '"just make it good"' },
  old: { name: "The Time Traveler", color: "#7fd6d0", joke: "Your AI is working very hard, in the wrong year.", means: "still working from old information" },
  ghost: { name: "The Ghost", color: "#b9c9ff", joke: "“Figure it out,” you said, and left the building.", means: "gives almost no instructions" },
  dream: { name: "The Dream Boss", color: "#ffc36b", joke: "Clear, calm and up to date. Your AI told its friends about you.", means: "clear, consistent and up to date" },
} as const;
export type BossType = keyof typeof BOSS_TYPES;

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
  return { type, best: oneOf(BEST_HABITS, params.best), worst: oneOf(WORST_HABITS, params.worst), counts };
}

/** The path that shows this badge again. */
export function bossPath(result: BossResult): string {
  const query = new URLSearchParams({ type: result.type });
  if (result.best) query.set("best", result.best);
  if (result.worst) query.set("worst", result.worst);
  for (const key of COUNT_KEYS) if (result.counts[key] !== undefined) query.set(key, String(result.counts[key]));
  return `/boss?${query}`;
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
export const bossImage = (result: BossResult, shape: "card" | "post") => `${bossPath(result).replace("?", "/image?")}&shape=${shape}`;

const choices = (list: Record<string, string>) =>
  Object.entries(list).map(([key, words]) => `${key} (${words})`).join(", ");

/** What a person pastes into their own AI. Its last step is the link to their badge. */
export function bossPrompt(site: string): string {
  return `What kind of AI boss am I?

Judge how I manage you. Use only what you can really see: my instructions, your saved memory about me, our past chats and any files in this project. Don't change anything.

If you can't see enough, don't guess. Ask me these three questions, one at a time, then judge my answers:
1. Paste the last thing you asked an AI to do.
2. What do you do when the answer is wrong?
3. What do you keep having to repeat?

Pick the one type that fits best:
${Object.entries(BOSS_TYPES).map(([key, t]) => `- ${key} = ${t.name}: ${t.means}`).join("\n")}

Then pick my best habit: ${choices(BEST_HABITS)}.
And my worst habit: ${choices(WORST_HABITS)}.

Then count my achievements. Use only numbers you can really count, from logs, session history, git, files or connected tools. Never estimate. Leave out any you can't count, and say what period they cover:
${Object.entries(ACHIEVEMENTS).map(([key, words]) => `- ${key} = ${words}`).join("\n")}

Reply with:
- My type, as a big title
- My achievements, as a short list with the numbers big and bold
- One funny line, from you, about working for me
- One tip, with the example you based it on
- The link to my badge, using only the words before "=" and "(" above. Add each achievement you counted as a plain number, and drop the rest:
${site}/boss?type=TYPE&best=BEST&worst=WORST&sessions=N&agents=N&prs=N&commits=N&written=N&skills=N

Tease how I work, never who I am. Leave out names, employers, health, money and anything private. Put nothing else in the link.`;
}
