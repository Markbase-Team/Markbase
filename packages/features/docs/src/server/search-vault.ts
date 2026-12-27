import { supabase } from "@markbase/server/supabase";

/** Words of a question worth looking for. More than these cost time and find little more. */
const MOST_WORDS = 24;
/** Chinese, Japanese and Korean, which are written without spaces. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/**
 * The words to look for in a text, each once. A run of characters with no
 * spaces in it is looked for three at a time: which of them are one word is not
 * known, and three is the shortest the index finds.
 */
export function searchWords(text: string): string[] {
  const words = (text.toLowerCase().match(/[\p{L}\p{N}](?:[\p{L}\p{N}\p{M}_.:/-]*[\p{L}\p{N}\p{M}])?/gu) ?? []).flatMap((word) => {
    // Latin and unspaced text often touch: "k3s默认".
    const parts = word.match(new RegExp(`${UNSPACED.source}+|(?:(?!${UNSPACED.source}).)+`, "gu"))!;
    return parts.flatMap((part) => {
      if (!UNSPACED.test(part) || [...part].length <= 3) return part.length > 1 ? [part] : [];
      const letters = [...part];
      return letters.slice(2).map((_, i) => letters.slice(i, i + 3).join(""));
    });
  });
  return [...new Set(words)].slice(0, MOST_WORDS);
}

/**
 * The documents of a vault closest to some words, closest first, by id. It
 * asks for no person: whoever calls it decides which of them its caller may see.
 * `dream`: only the dream's own files, or none of them; null for both.
 */
export async function searchVault(vaultId: string, words: readonly string[], page: { dream: boolean | null; skip: number; most: number }): Promise<string[]> {
  if (words.length === 0) return [];
  const { data, error } = await supabase.schema("docs").rpc("search_vault", { vault: vaultId, words, ...page });
  if (error) throw error;
  return (data as { id: string }[]).map((hit) => hit.id);
}
