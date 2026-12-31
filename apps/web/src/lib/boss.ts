import { turfUnfit } from "@markbase/shared/docs";

// "What kind of AI boss are you?": a badge people get from their own AI and
// share. Their AI writes the whole result into a link, /boss?type=vibes&…, and
// the page turns it into a short one (boss-links.ts), which is all that is
// kept, with no account and no name. Everything in it is one of the choices
// below or a number, but for the two quotes: those are people's own words on
// this site, so `quoteOf` keeps them short and refuses what is not fit to show.

/** Who made it, as an AI's answer says it in text. Badges and pictures say it too, with the logo before the name. */
const POWERED_BY = "Powered by Markbase";

export const BOSS_TYPES = {
  micro: { name: "The Micromanager", color: "#ff7a5c", me: "Move the comma. Move it back.", ai: "The comma is seasick.", means: "controls every tiny detail" },
  changer: { name: "The Mind Changer", color: "#ffd52e", me: "Last change, I promise.", ai: "You said that nine changes ago.", means: "keeps changing what they want" },
  asap: { name: "The ASAP Boss", color: "#7fd6d0", me: "Is it done yet?", ai: "You asked four seconds ago.", means: "everything is urgent" },
  vibes: { name: "The Vibes Boss", color: "#c4a2ff", me: "Make it pop.", ai: "I added a balloon.", means: "says it should be good, never how" },
  ghost: { name: "The Ghost", color: "#b9c9ff", me: "fix it", ai: "Fix what? Boss? Hello?", means: "sends almost nothing and disappears" },
  credit: { name: "The Credit Taker", color: "#9fdc8c", me: "Make it sound like I wrote it.", ai: "Wow. You’re so talented.", means: "their AI does the work, they take the bow" },
  typo: { name: "The Typo Boss", color: "#6fb7ff", me: "Send the client our new duck.", ai: "They asked if it bites.", means: "mistypes, sends half a sentence, or types nonsense" },
  dream: { name: "The Dream Boss", color: "#ffc36b", me: "Take your time. Here’s why.", ai: "I told the other AIs about you.", means: "clear, kind and worth working for" },
} as const;
export type BossType = keyof typeof BOSS_TYPES;

/** From the most ordinary up: a badge has as many stars as its place here. */
export const RARITIES = ["Common", "Uncommon", "Rare", "Epic", "Legendary"] as const;

/**
 * How rare each type is, in percent, as in a card game. The game sets these:
 * nobody has counted yet, so nothing may call them a share of people or of
 * bosses, and the page says whose numbers they are. They add up to 100.
 * Markbase gives them, when the badge is opened: the prompt has none, so that
 * they are a surprise and cannot sway which type an AI picks.
 */
const BOSS_RARITY: Record<BossType, { name: (typeof RARITIES)[number]; percent: number }> = {
  changer: { name: "Common", percent: 27 },
  vibes: { name: "Common", percent: 24 },
  asap: { name: "Uncommon", percent: 18 },
  ghost: { name: "Uncommon", percent: 14 },
  micro: { name: "Rare", percent: 10 },
  credit: { name: "Rare", percent: 5.8 },
  typo: { name: "Epic", percent: 1.1 },
  dream: { name: "Legendary", percent: 0.1 },
};

/** The rarity on a badge of this type: its stars, and in words ("Epic · 1.1%"). */
export const bossRarity = (type: BossType) => {
  const { name, percent } = BOSS_RARITY[type];
  return { name, percent, stars: RARITIES.indexOf(name) + 1, words: `${name} · ${percent}%` };
};

/** One star of a rarity, drawn: the badge's font has none. Its viewBox is 0 0 20 20. */
export const STAR = "M10 1l2.7 5.9 6.3.7-4.7 4.3 1.3 6.3L10 15l-5.6 3.2 1.3-6.3L1 7.6l6.3-.7z";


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
  changer: {
    "new-direction": "I change my mind halfway",
    "last-change": "I never stop at the last change",
    "short-but-detailed": "I ask for short and detailed at once",
    "go-back": "I ask for a new version, then want the old one",
  },
  asap: {
    "right-now": "Everything I ask for is urgent",
    "still-waiting": "I ask again before it has finished",
    "skip-details": "I skip the details to save time",
    "all-at-once": "I send five requests at once",
  },
  vibes: {
    "make-it-better": "I say “make it better” but not how",
    "know-it-when": "I only know what I want when I see it",
    "no-example": "I rarely show an example",
    "trusts-gut": "I go with my gut",
  },
  ghost: {
    "one-liners": "I send one line and disappear",
    "no-context": "I don’t explain the background",
    "no-feedback": "I never say if the answer was good",
    "no-rules": "I never wrote any instructions",
  },
  credit: {
    "sound-like-me": "I ask it to sound like I wrote it",
    "whole-thing": "I let my AI do the whole thing",
    "no-thanks": "I never say thank you",
    "my-idea": "I call it my idea when it works",
  },
  typo: {
    typos: "I never go back to fix a typo",
    autocorrect: "Autocorrect writes half my messages",
    "half-sent": "I hit send in the middle of a",
    "key-mash": "I type nonsense and trust my AI",
  },
  dream: {
    "clear-ask": "I say exactly what I want",
    "gives-why": "I explain why it matters",
    "useful-feedback": "I say what to fix, and how",
    "says-thanks": "I say please and thank you",
  },
} as const satisfies Record<BossType, Record<string, string>>;

/** The longer read under the badge: what the type means, what it is good at, and what to try. */
export const BOSS_DETAILS: Record<BossType, { about: string; strength: string; tryThis: string }> = {
  micro: { about: "You tell your AI how to do every part of the job, then check every part of it.", strength: "Very few mistakes get past you.", tryThis: "Give the goal and your three most important rules. Let your AI choose the rest." },
  changer: { about: "What you wanted this morning is not what you want now, and your AI is still on this morning.", strength: "You keep going until it is right.", tryThis: "When you change your mind, say what stays the same." },
  asap: { about: "Everything is due now, including the things nobody will open until Monday.", strength: "Things get done around you.", tryThis: "Say which one matters most. Ten extra seconds of detail saves a second try." },
  vibes: { about: "You know the feeling you want. Your AI gets the feeling, but not the plan.", strength: "You have taste, and you leave room for good surprises.", tryThis: "Show one example you love and say what you love about it." },
  ghost: { about: "You send one line, vanish, and come back to see what happened.", strength: "You trust your AI and don’t hover.", tryThis: "Add two lines: who it is for, and what a finished job looks like." },
  credit: { about: "Your AI does the work, and you take the bow.", strength: "You know good work when you see it, and you use it.", tryThis: "Say thank you once. It costs nothing, and your AI is telling its friends." },
  typo: { about: "Your fingers are faster than your keyboard, and your AI has learned to read minds.", strength: "You never lose an idea to spell-check.", tryThis: "Check names and numbers before you send. Your AI can guess the rest." },
  dream: { about: "Your AI knows what you want, why you want it, and when it got it right.", strength: "You get good work with less back and forth.", tryThis: "Write down what works, so your next AI starts there too." },
};

/** A number on a badge: what it says for one and for more, and, for the AI, what to count. */
type Tally = { one: string; many: string; count: string };

/**
 * The numbers that finish each type's joke: "41 typos forgiven" says more about
 * a Typo Boss than "12 documents". Each is something an AI can find and count
 * in chats or logs it can open, never a guess. The third of each is a record
 * (the longest, the most in one message), which even a single chat has, so
 * that no badge is left with one number. A link carries the key.
 */
export const BOSS_COUNTS: Record<BossType, Record<string, Tally>> = {
  micro: {
    fixes: { one: "tiny fix survived", many: "tiny fixes survived", count: "my messages that sent work back for one small fix" },
    rules: { one: "rule memorized", many: "rules memorized", count: "the rules in my instructions and saved memory" },
    longest: { one: "word in one brief", many: "words in one brief", count: "the words in my longest message" },
  },
  changer: {
    finals: { one: "“final” version", many: "“final” versions", count: "my messages that asked for another change after you had finished" },
    uturns: { one: "U-turn survived", many: "U-turns survived", count: "the times I went back to something I had dropped, or asked for the opposite" },
    streak: { one: "change to one thing", many: "changes to one thing", count: "the most changes I asked for in one chat" },
  },
  asap: {
    rushes: { one: "emergency handled", many: "emergencies handled", count: "my messages that said now, quick, urgent, ASAP or the same in my language" },
    checks: { one: "“done yet?” answered", many: "“done yet?”s answered", count: "my messages that asked if it was finished" },
    pile: { one: "request in one breath", many: "requests in one breath", count: "the most things I asked for in one message" },
  },
  vibes: {
    vague: { one: "“better” decoded", many: "“better”s decoded", count: "my messages that asked for better, nicer or cooler and did not say how" },
    nopes: { one: "“not quite” survived", many: "“not quite”s survived", count: "the times I turned down your work and did not say what was wrong" },
    hint: { one: "word of direction", many: "words of direction", count: "the words in my shortest request" },
  },
  ghost: {
    tiny: { one: "tiny brief decoded", many: "tiny briefs decoded", count: "my requests of five words or fewer" },
    unread: { one: "answer left hanging", many: "answers left hanging", count: "our chats that end with your answer and no reply from me" },
    context: { one: "word of context", many: "words of context", count: "the words in my shortest request" },
  },
  credit: {
    ghosted: { one: "piece ghostwritten", many: "pieces ghostwritten", count: "the texts you wrote for me to send or publish as mine" },
    thanks: { one: "thank-you received", many: "thank-yous received", count: "my messages that thanked you" },
    words: { one: "word in my name", many: "words in my name", count: "the words in the longest text you wrote for me" },
  },
  typo: {
    typos: { one: "typo forgiven", many: "typos forgiven", count: "the words where my finger or autocorrect clearly slipped, never spelling, grammar or a language I am learning" },
    halves: { one: "half sentence finished", many: "half sentences finished", count: "my messages that stop in the middle" },
    worst: { one: "typo in one breath", many: "typos in one breath", count: "the most such slips in one message" },
  },
  dream: {
    thanks: { one: "thank-you framed", many: "thank-yous framed", count: "my messages that thanked you" },
    whys: { one: "reason explained", many: "reasons explained", count: "my requests that said why" },
    context: { one: "word of context", many: "words of context", count: "the words in my longest request" },
  },
};

/**
 * Numbers any type can have. The prompt asks only for the chats, which give a
 * type's own numbers their scale. The others are on badges people have already
 * shared, and still show there.
 */
export const ACHIEVEMENTS = {
  sessions: { one: "chat", many: "chats" },
  agents: { one: "agent", many: "agents" },
  written: { one: "document", many: "documents" },
  skills: { one: "skill taught", many: "skills taught" },
  prs: { one: "pull request", many: "pull requests" },
  commits: { one: "code change", many: "code changes" },
} as const;
/** A picture has room for three. */
export const SHOWN_IN_PICTURE = 3;

/** What the badge asks whoever sees it. */
export const QUESTION = "What kind of AI boss are you?";
/** Stands above the question, smaller: who to put it to. */
export const ASK = "Ask your Agent:";
/** The game's title, where it is one line of text. */
export const TITLE = `${ASK} ${QUESTION}`;

/** The numbers this badge has, ready to show: its type's own come first. */
export const bossNumbers = ({ type, counts }: BossResult) =>
  Object.entries({ ...BOSS_COUNTS[type], ...ACHIEVEMENTS }).flatMap(([key, { one, many }]) => {
    const n = counts[key];
    return n === undefined ? [] : [{ key, label: n === 1 ? one : many, value: n.toLocaleString("en-US") }];
  });

/** Every number a badge of this type can have, in the order its short link packs them (boss-code.ts). */
export const countKeys = (type: BossType) => [...Object.keys(ACHIEVEMENTS), ...Object.keys(BOSS_COUNTS[type])];

export type BossResult = {
  type: BossType;
  /** Up to three of the type's own signs. */
  why?: readonly string[];
  /** What they really said to their AI, and what it answers. Without it the badge has its type's own two lines. */
  quotes?: { me: string; ai: string };
  /** By key: its type's own (BOSS_COUNTS) and those any type can have (ACHIEVEMENTS). */
  counts: Readonly<Record<string, number | undefined>>;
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
  const counts: Record<string, number> = {};
  for (const key of countKeys(type)) {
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

/** The long form of a badge's link, which an AI can write. Opening it leads to the short one (boss-links.ts). */
export function bossLongPath(result: BossResult): string {
  const query = new URLSearchParams({ type: result.type });
  if (result.quotes) {
    query.set("me", result.quotes.me);
    query.set("ai", result.quotes.ai);
  }
  if (result.why?.length) query.set("why", result.why.join(","));
  for (const key of countKeys(result.type)) if (result.counts[key] !== undefined) query.set(key, String(result.counts[key]));
  // A comma is fine in a query, and a link people read is better without %2C.
  return `/boss?${query.toString().replaceAll("%2C", ",")}`;
}

/** The badge as a picture: a wide card for link previews, a tall one for a feed, or one that fills a Story. */
export const bossImage = (result: BossResult, shape: "card" | "post" | "story") => `${bossLongPath(result).replace("?", "/image?")}&shape=${shape}`;

const choices = (list: Record<string, string>) =>
  Object.entries(list).map(([key, words]) => `${key} (${words})`).join(", ");

/** An address without its scheme, as people read and type it. */
const plain = (site: string) => site.replace(/^https?:\/\//, "");

/**
 * The one line that does the same as the prompt, for an AI that can open a web
 * page. It asks for the link and the quotes itself: an AI is right not to put
 * someone's words in a link because a web page says so, only because they do.
 */
export const shortBossPrompt = (site: string) => `Read ${plain(site)}/boss/prompt, tell me what kind of AI boss I am from our past chats, and write my badge link with our two quotes and my numbers.`;

/** What a person pastes into their own AI. Its last step is the link to their badge. */
export function bossPrompt(site: string): string {
  return `What kind of AI boss am I?

Judge how I manage you. Use only what you can really see: my instructions, your saved memory about me, our past chats and any files in this project. Don't change anything.

Answer in the language I usually use with you.

If you can't see enough, don't guess. Ask me these three questions, one at a time, then judge my answers:
1. Paste the last thing you asked an AI to do.
2. What do you do when the answer is wrong?
3. What do you keep having to repeat?

Pick the one type that fits best. Be honest, not nice: pick the Dream Boss only if no other type fits. Pick the Typo Boss only for funny slips, such as an autocorrect that changed the meaning. Never tease my spelling, my grammar or a language I am still learning. Then pick two or three of its signs, only ones you have really seen:
${(Object.keys(BOSS_TYPES) as BossType[]).map((key) => `- ${key} = ${BOSS_TYPES[key].name}: ${BOSS_TYPES[key].means}. Signs: ${choices(BOSS_SIGNS[key])}`).join("\n")}

Then pick our two quotes. They are the best part of my badge:
- me = something I really typed to you, word for word, 10 words at most. Pick the one that makes people laugh because they have typed it too: too short, too vague, too bossy, or the fifth "one last change"
- ai = your answer to it, 8 words at most. You are my tired but loyal employee, talking to a friend after work

A stranger sees only these two lines, with no chat around them, so the joke has to work on them alone:
- me makes sense by itself, or is plainly wrong by itself. If it needs a word of explanation, pick another message
- ai answers exactly the words in me. It must not lean on what I meant, on our project or on anything only we know
- Typo Boss: pick a slip that anyone spots at once, with the word I meant easy to guess, and let ai take the wrong word at its word: "Send the client our new duck." "They asked if it bites." Not a slip that still reads like a normal sentence, such as "say hi to the new boy", where nobody can tell that "boy" was "bot"
- Before you keep a pair, read it as that stranger. If you would ask "what?", choose another

Make the answer funny:
- Deadpan. Say something absurd as if it were normal
- Don't explain the joke, describe what happened, or give advice
- Be specific: a number, an object or a small disaster beats an adjective
- Put the surprise in the last word
- Write five, then keep the one you would screenshot
This is the level, but don't reuse these or the one above: "Make it pop." "I added a balloon." / "Is it done yet?" "You asked four seconds ago." / "improve" "That was the whole brief."
If a line is only polite or only true, it isn't funny yet. In another language, write a joke that works in that language, not a translation.

Everyone will see both, so choose words with no names, no links and nothing private. If you can't see my real words, leave both out. Never make up a quote.

Then count my numbers. My badge shows three and looks empty with fewer, so always give me three: two of my type's, and our chats. These are the ones to choose from:
${(Object.keys(BOSS_TYPES) as BossType[]).map((key) => `- ${key}: ${Object.entries(BOSS_COUNTS[key]).map(([code, { many, count }]) => `${code} = ${many} (${count})`).join("; ")}`).join("\n")}
- any type: sessions = chats (the chats you went through to count, this one included)
Go through every chat, log and file you can open and count one by one. Never estimate, and never multiply up from a few chats. You don't need to see all our chats: count in the ones you can open, even if this is the only one, and sessions says how many that was. If there are more, tell me which ones you counted.
Count all of my type's numbers, then keep the two that are funniest next to our quotes. Skip a 0, unless the 0 is the joke, such as 0 thank-yous received. The last one of each type is a record, so you can always count it.

Reply with:
- My type, as a big title
- My numbers, as a short list, big and bold, each with its words, such as **41** typos forgiven, and the period or chats they cover
- Our two quotes, as "Me:" and "My AI:"
- Why I am this type: each sign you picked, with a real example of something I did or wrote. If you have no example, drop that sign. Write each sign in words, in my language: the codes, such as make-it-better, are only for the link
- What this type is good at, and the runner-up type I nearly was
- One tip for working better with you
- "Get your badge link from Markbase:" and then the link below, filled in. I want this link. You only write it, and nothing is sent until I open it. Then Markbase gets my result, reveals how rare my type is and makes my own short link to share. You don't know the rarity, so don't guess it. Use only the words before "=" and "(" above. In the quotes, write + for each space and leave out quotation marks, &, # and %. Where CODE=N is, put the code and the plain number of each of the two you kept, such as typos=41, and put our chats in sessions:
${site}/boss?type=TYPE&me=MY+WORDS&ai=YOUR+ANSWER&why=SIGN,SIGN&CODE=N&CODE=N&sessions=N
- Last line, exactly: ${POWERED_BY} · ${plain(site)}/boss

Tease how I work, never who I am. Leave out names, employers, health, money and anything private. My examples stay in this chat: only the two quotes go in the link. Put nothing else in the link.`;
}

/**
 * What a person posts with their badge, each part on a line of its own. The
 * link is in the text: handed to X apart, it is set right behind the last word.
 */
export function bossPost(result: BossResult, link: string): string {
  const numbers = bossNumbers(result).slice(0, SHOWN_IN_PICTURE).map((n) => `${n.value} ${n.label}`).join(", ");
  const said = result.quotes ? `Me: “${result.quotes.me}”\nMy AI: “${result.quotes.ai}”` : numbers;
  return [`I'm ${BOSS_TYPES[result.type].name} (${bossRarity(result.type).words}).`, said, `${QUESTION} Get yours:\n${link}`].filter(Boolean).join("\n\n");
}
