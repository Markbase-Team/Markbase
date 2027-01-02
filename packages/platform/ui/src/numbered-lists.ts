import { list } from "micromark-core-commonmark";
import type { Code, Construct, Effects, Extension, State, TokenizeContext } from "micromark-util-types";
import type { Processor } from "unified";

const isDigit = (code: Code) => code !== null && code >= 48 && code <= 57;
const isSpace = (code: Code) => code === -2 || code === -1 || code === 32;

/**
 * `4. words`, with something after the number. Three digits at most, so that a
 * sentence broken before a year ("… came out in⏎2024. It …") stays a sentence.
 */
const shortNumber: Construct = {
  partial: true,
  tokenize(effects: Effects, ok: State, nok: State): State {
    let digits = 0;
    return start;

    function start(code: Code): State | undefined {
      effects.enter("data");
      return number(code);
    }
    function number(code: Code): State | undefined {
      if (isDigit(code) && digits < 3) {
        digits++;
        effects.consume(code);
        return number;
      }
      if (digits === 0 || (code !== 46 && code !== 41)) return nok(code);
      effects.consume(code);
      return space;
    }
    function space(code: Code): State | undefined {
      if (!isSpace(code)) return nok(code);
      effects.consume(code);
      return words;
    }
    function words(code: Code): State | undefined {
      if (isSpace(code)) {
        effects.consume(code);
        return words;
      }
      // The end of the line or of the text: a number alone starts no list.
      if (code === null || code < 0) return nok(code);
      effects.exit("data");
      return ok(code);
    }
  },
};

/** CommonMark's own list, told that it does not stand right under a paragraph. */
const listUnderParagraph: Construct = {
  ...list,
  tokenize(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
    if (!this.interrupt) return nok;
    const context = Object.create(this, { interrupt: { value: false, writable: true } }) as TokenizeContext;
    return effects.check(shortNumber, list.tokenize.call(context, effects, ok, nok), nok);
  },
};

const DIGITS = Array.from({ length: 10 }, (_, i) => 48 + i);
const extension: Extension = {
  document: Object.fromEntries(DIGITS.map((code) => [code, listUnderParagraph])),
};

/**
 * Lets a numbered list that goes on from an earlier one ("4. …") start on the
 * line under a paragraph. CommonMark allows that only of a list that starts at
 * 1 and runs any other into the paragraph, and agents number on across headings.
 */
export function remarkNumberedLists(this: Processor): void {
  const data = this.data() as { micromarkExtensions?: Extension[] };
  (data.micromarkExtensions ??= []).push(extension);
}
