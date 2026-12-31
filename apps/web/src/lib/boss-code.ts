import { ACHIEVEMENTS, BEST_HABITS, BOSS_SIGNS, BOSS_TYPES, WORST_HABITS, type BossResult, type BossType } from "./boss";

// The short link Markbase makes for a badge: /boss/<code>. The code is the
// result itself, packed into a few bytes, so a link never expires and there is
// nothing to store. A chat AI cannot do this packing (or call an API), so it
// writes the long form, /boss?type=…, and the page answers with this one.
//
// The order of the lists in boss.ts is part of every link people have shared:
// add to the END of a list, and never remove or move an entry. The test pins
// a few codes to catch it.

type Counts = BossResult["counts"];
const keys = <T extends object>(list: T) => Object.keys(list) as (keyof T & string)[];
const TYPES = keys(BOSS_TYPES);
const BEST = keys(BEST_HABITS);
const WORST = keys(WORST_HABITS);
const COUNTS = keys(ACHIEVEMENTS);

/** A number as bytes of seven bits, the lowest first. */
function varint(n: number): number[] {
  const bytes: number[] = [];
  for (; n > 127; n = Math.floor(n / 128)) bytes.push((n % 128) | 128);
  return [...bytes, n];
}

/** This badge as the code of its short link. */
export function bossCode({ type, why = [], best, worst, counts }: BossResult): string {
  const signs = keys(BOSS_SIGNS[type]).reduce((bits, sign, i) => (why.includes(sign) ? bits | (1 << i) : bits), 0);
  const shown = COUNTS.reduce((bits, key, i) => (counts[key] === undefined ? bits : bits | (1 << i)), 0);
  return Buffer.from([
    TYPES.indexOf(type),
    signs,
    best ? BEST.indexOf(best) + 1 : 0,
    worst ? WORST.indexOf(worst) + 1 : 0,
    ...varint(shown),
    ...COUNTS.flatMap((key) => (counts[key] === undefined ? [] : varint(counts[key]))),
  ]).toString("base64url");
}

/** The badge a code stands for, or null when no badge has that code. */
export function badgeOfCode(code: string): BossResult | null {
  if (!/^[\w-]{6,80}$/.test(code)) return null;
  const bytes = [...Buffer.from(code, "base64url")];
  const next = () => {
    let n = 0;
    for (let scale = 1; ; scale *= 128) {
      const byte = bytes.shift() ?? 0;
      n += (byte & 127) * scale;
      if (byte < 128 || scale > 1e6) return n;
    }
  };
  const [t = -1, signs = 0, b = 0, w = 0] = bytes.splice(0, 4);
  const type: BossType | undefined = TYPES[t];
  if (!type) return null;
  const shown = next();
  const counts: Counts = {};
  COUNTS.forEach((key, i) => {
    if (shown & (1 << i)) counts[key] = next();
  });
  const why = keys(BOSS_SIGNS[type]).filter((_, i) => signs & (1 << i));
  const result: BossResult = { type, ...(why.length ? { why } : {}), best: BEST[b - 1], worst: WORST[w - 1], counts };
  // Only what bossCode writes is a badge: anything else in the bytes shows here.
  const valid = why.length <= 3 && Object.values(counts).every((n) => n <= 999_999) && bossCode(result) === code;
  return valid ? result : null;
}

/** Where this badge opens: the link Markbase gives its owner to share. */
export const bossPath = (result: BossResult) => `/boss/${bossCode(result)}`;
