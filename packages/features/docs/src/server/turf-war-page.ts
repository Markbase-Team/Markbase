import { minCapability, type Actor, type Capability } from "./auth";

// Which document Infinite Turf War is played on, and who may write to it.
// Apart from the game itself (turf-war.ts) because every request about a
// document asks (docs-auth.ts).

/** The document the game is played on, or null when this instance has none. */
export const turfWarDoc = (): string | null => process.env.TURF_WAR_DOC || null;
export const isTurfWar = (docId: string): boolean => docId === turfWarDoc();

/**
 * What an actor may do to a document, once the game has had its say: its page
 * changes by moves, so to everyone else it is a page to read. That includes
 * the owner's own agents and sync, whatever their key allows. The owner, signed
 * in, still edits it by hand, which is how a line is removed or the board put
 * right.
 */
export function onTurfWar(docId: string, ownerId: string, actor: Actor, capability: Capability | null): Capability | null {
  if (capability === null || !isTurfWar(docId)) return capability;
  return actor.kind === "user" && actor.userId === ownerId ? capability : minCapability(capability, "viewer");
}
