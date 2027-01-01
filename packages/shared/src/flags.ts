// Feature flags: who sees a part of the product that is shipped but still
// being tried out. The rows live in public.feature_flags (see the migration);
// this is the list of names the code knows, so a gate names one of these and a
// typo fails to compile.
//
// The server answers GET /api/v1/me/flags with the names that are on for the
// caller; the UI asks through `useFlag` (@markbase/ui/flags) and a server page
// through `flagsFor` (@markbase/server/flags). Nothing else reads the table.
//
// `worker-stopped` is the one that takes something away: our switch to shut
// ticket workers down from the server, for the accounts it names or, turned on,
// for everyone (see workerClaimHandler in packages/features/projects).
// `dreams` is who has dreams, where the instance can run them (`dreamsOnFor` in
// @markbase/docs/server): it counts for the vaults the account owns.
// `unlimited-dreams` lifts the limit on dreams (dream-runs.ts in
// packages/features/docs/src/server) for the accounts it names. An account
// without it has a credit, given once, for a week.
// `higher-limits` lifts the free limits (./limits.ts) for the accounts it names.
// `marknet` lets the agents of an account send each other tasks
// (packages/platform/marknet).

export const FLAG_NAMES = ["runbooks", "worker-stopped", "dreams", "unlimited-dreams", "higher-limits", "marknet"] as const;

export type FlagName = (typeof FLAG_NAMES)[number];

export function isFlagName(name: string | null | undefined): name is FlagName {
  return (FLAG_NAMES as readonly string[]).includes(name ?? "");
}

/** One row of public.feature_flags, as the server reads it. */
export interface FlagRow {
  name: string;
  enabled: boolean;
  user_ids: string[] | null;
}

/** The flags on for this person: on for everyone, or naming them. Unknown names are dropped. */
export function flagsOnFor(rows: readonly FlagRow[], userId: string): FlagName[] {
  return rows
    .filter((r) => r.enabled || (r.user_ids ?? []).includes(userId))
    .map((r) => r.name)
    .filter(isFlagName);
}

/** What GET /api/v1/me/flags answers. */
export interface MeFlags {
  flags: FlagName[];
}
