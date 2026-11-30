// A JSON value as every parsed body, config file and stored column is, and
// the one guard that tells an object from the rest. Every package that reads
// JSON of unknown shape narrows with this; a local copy drifts (the AGENTS.md
// rule on one definition per shared question).

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

/** An object, as opposed to a list, a scalar or null. */
export function isJsonObject(value: Json | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
