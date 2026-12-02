import { flagsOnFor, type FlagName, type FlagRow } from "@markbase/shared/flags";
import { supabase } from "./supabase";

// The one reader of public.feature_flags. See @markbase/shared/flags.

/** The flags on for this person. A database that does not answer leaves every flag off. */
export async function flagsFor(userId: string): Promise<FlagName[]> {
  const { data, error } = await supabase
    .from("feature_flags")
    .select("name, enabled, user_ids")
    .returns<FlagRow[]>();
  if (error) {
    console.error("[flags] feature_flags:", error.message);
    return [];
  }
  return flagsOnFor(data ?? [], userId);
}

/** Whether one flag is on for this person. */
export async function flagOn(name: FlagName, userId: string): Promise<boolean> {
  return (await flagsFor(userId)).includes(name);
}
