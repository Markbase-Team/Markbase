import type { MarkdreamMemory } from "./markdream";

/**
 * What the dream remembers, without the documents in `docIds`: as if it had
 * never read them, so one that comes back is read anew. `rewritten` are the
 * pages their words were taken off, whose descriptions may still tell what
 * they said, and `gone` the ones nothing was left of. A page that is gone this
 * way was not deleted by a person: another document may need one of its name.
 */
export function memoryWithout(memory: MarkdreamMemory, docIds: readonly string[], rewritten: readonly string[], gone: readonly string[]): MarkdreamMemory {
  if (docIds.length === 0) return memory;
  const { dream, check, pages } = structuredClone(memory);
  for (const id of docIds) {
    delete dream.docs[id];
    delete dream.pending?.[id];
    delete check.docs[id];
  }
  for (const [key, pair] of Object.entries(check.pairs)) if (pair.docs.some((id) => docIds.includes(id))) delete check.pairs[key];
  // The check's notes went from every page, and each is written here word for word.
  delete dream.marks;
  for (const id of rewritten) if (pages[id]) pages[id].description = "";
  const lost = new Set(gone);
  // Pages merged into one that is gone went with it, however many merges ago.
  for (let more = true; more; ) {
    const into = Object.keys(dream.pages).filter((id) => !lost.has(id) && lost.has(dream.pages[id].mergedInto ?? ""));
    for (const id of into) lost.add(id);
    more = into.length > 0;
  }
  const names = new Set([...lost].flatMap((id) => (dream.pages[id] ? [dream.pages[id].slug] : [])));
  for (const [from, to] of Object.entries(dream.moved)) if (names.has(from) || names.has(to)) delete dream.moved[from];
  for (const id of lost) {
    delete dream.pages[id];
    delete pages[id];
  }
  return { version: 1, dream, check, pages };
}
