import { supabase } from "@markbase/server/supabase";

// A person's name, as others see it: on a published page, on a version, in a
// share invitation.
//
// There is no profiles table; the name lives in the account's auth metadata.
// Two sources, in this order:
//
//   1. `display_name` — what the person set in Settings. Always wins.
//   2. `full_name` / `name` — what a Google sign-in brought along. Nobody typed
//      it into Markbase, and it is rewritten from the Google profile on every
//      sign-in, which is why the chosen name has a key of its own.
//
// An email-and-password account has neither until the person sets one.

/** The auth metadata keys a name can be in. */
export interface NameMetadata {
  display_name?: string | null;
  full_name?: string | null;
  name?: string | null;
}

/** Longest display name accepted — a name, not a paragraph. */
export const DISPLAY_NAME_MAX = 80;

const clean = (s: string | null | undefined): string | null => {
  const t = (s ?? "").trim();
  return t ? t : null;
};

/** The name to show for this metadata: the chosen one, else the sign-in's, else null. */
export function resolveName(meta: NameMetadata | null | undefined): string | null {
  return clean(meta?.display_name) ?? clean(meta?.full_name) ?? clean(meta?.name);
}

export async function getUserDisplay(
  userId: string
): Promise<{ email: string | null; name: string | null }> {
  try {
    const { data } = await supabase.auth.admin.getUserById(userId);
    const u = data?.user;
    return {
      email: u?.email ?? null,
      name: resolveName(u?.user_metadata as NameMetadata | undefined),
    };
  } catch {
    return { email: null, name: null };
  }
}

/** What Settings shows: the name the person chose (if any), and what is shown without one. */
export interface UserProfile {
  email: string | null;
  /** The name set in Settings; null when none was. */
  display_name: string | null;
  /** The sign-in's name — what is used while `display_name` is null. */
  fallback_name: string | null;
  /** Whether the "Connect an agent" modal has been shown to this account. */
  connect_modal_seen: boolean;
}

/**
 * The one-time "Connect an agent" modal is remembered in the same metadata,
 * per account rather than per browser, so it is shown once to a person — not
 * once on each device they open Markbase on.
 */
interface OnboardingMetadata {
  connect_modal_seen_at?: string | null;
  /** When the person answered the one window that tells an older account about dreams. */
  dream_intro_answered_at?: string | null;
}

export async function getUserProfile(userId: string): Promise<UserProfile> {
  const { data, error } = await supabase.auth.admin.getUserById(userId);
  if (error) throw new Error(error.message);
  const meta = (data.user?.user_metadata ?? {}) as NameMetadata & OnboardingMetadata;
  return {
    email: data.user?.email ?? null,
    display_name: clean(meta.display_name),
    fallback_name: clean(meta.full_name) ?? clean(meta.name),
    connect_modal_seen: Boolean(clean(meta.connect_modal_seen_at)),
  };
}

/** When this account was made. */
export async function accountMadeAt(userId: string): Promise<Date> {
  const { data, error } = await supabase.auth.admin.getUserById(userId);
  if (error) throw new Error(error.message);
  return new Date(data.user.created_at);
}

/**
 * Record that this account has been shown the "Connect an agent" modal. The
 * first time is kept: a second call (two tabs, a retry) leaves it as it was.
 */
export async function markConnectModalSeen(userId: string): Promise<UserProfile> {
  await noteOnce(userId, "connect_modal_seen_at");
  return getUserProfile(userId);
}

async function noteOnce(userId: string, what: keyof OnboardingMetadata): Promise<void> {
  const { data, error } = await supabase.auth.admin.getUserById(userId);
  if (error) throw new Error(error.message);
  const current = (data.user?.user_metadata ?? {}) as OnboardingMetadata;
  if (clean(current[what])) return;
  const updated = await supabase.auth.admin.updateUserById(userId, { user_metadata: { ...current, [what]: new Date().toISOString() } });
  if (updated.error) throw new Error(updated.error.message);
}

/** The person has answered the window about dreams, so it does not open again, on any device. */
export const markDreamIntroAnswered = (userId: string): Promise<void> => noteOnce(userId, "dream_intro_answered_at");

/** Was this account here before `since`, and has it yet to be told of dreams? */
export async function awaitsDreamIntro(userId: string, since: Date): Promise<boolean> {
  const { data, error } = await supabase.auth.admin.getUserById(userId);
  if (error) throw new Error(error.message);
  return new Date(data.user.created_at) < since && !clean((data.user.user_metadata as OnboardingMetadata | undefined)?.dream_intro_answered_at);
}

/**
 * Set (or, with an empty string, clear) the name the person chose. Merged
 * into the metadata the account already has, so the sign-in's own keys stay.
 */
export async function setUserDisplayName(userId: string, displayName: string): Promise<UserProfile> {
  const name = clean(displayName);
  if (name && name.length > DISPLAY_NAME_MAX) {
    throw new Error(`A display name is at most ${DISPLAY_NAME_MAX} characters.`);
  }
  const { data, error } = await supabase.auth.admin.getUserById(userId);
  if (error) throw new Error(error.message);
  const meta = { ...(data.user?.user_metadata ?? {}), display_name: name };
  const updated = await supabase.auth.admin.updateUserById(userId, { user_metadata: meta });
  if (updated.error) throw new Error(updated.error.message);
  return getUserProfile(userId);
}
