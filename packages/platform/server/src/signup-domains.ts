import { isJsonObject, type Json } from "@markbase/shared/json";
import { fetchWithTimeout } from "@markbase/shared/timeout-fetch";
import { supabase } from "./supabase";

// The public list of throwaway email domains, copied into public.signup_domains.
// The database does the refusing (refuse_disposable_signup, which Supabase Auth
// asks before it creates a user); this keeps its list current, and asks it about
// an address we are about to write to.

/** Kept by the community, CC0: https://github.com/disposable-email-domains/disposable-email-domains */
export const DOMAIN_LIST_URL =
  "https://raw.githubusercontent.com/disposable-email-domains/disposable-email-domains/main/disposable_email_blocklist.conf";

/** The list holds over 12,000. Far fewer is a broken download, not a list. */
const FEWEST = 5_000;
/** A list with one of these in it is wrong, and would lock real people out. */
const NEVER = [
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "yahoo.com", "icloud.com", "me.com",
  "aol.com", "proton.me", "protonmail.com", "gmx.com", "gmx.de", "qq.com", "163.com", "126.com", "foxmail.com",
  "naver.com", "markbase.so",
];
const DOMAIN = /^[^\s@.]+(\.[^\s@.]+)+$/;

/** The domains of a downloaded list. Throws when it cannot be the real one. */
export function parseDomainList(text: string): string[] {
  const lines = text.split(/\r?\n/).map((line) => line.trim().toLowerCase());
  const domains = [...new Set(lines.filter((line) => DOMAIN.test(line)))];
  if (domains.length < FEWEST) throw new Error(`the list of throwaway domains has only ${domains.length}`);
  const wrong = NEVER.filter((domain) => domains.includes(domain));
  if (wrong.length > 0) throw new Error(`the list of throwaway domains names ${wrong.join(", ")}`);
  return domains;
}

/**
 * Replace the listed domains with today's list, and say how many it holds. On
 * any failure it throws and the list in the database stays as it was.
 */
export async function refreshSignupDomains(): Promise<number> {
  const res = await fetchWithTimeout(DOMAIN_LIST_URL);
  if (!res.ok) throw new Error(`the list of throwaway domains answered ${res.status}`);
  const domains = parseDomainList(await res.text());
  const { data, error } = await supabase.rpc("replace_listed_signup_domains", { domains });
  if (error) throw new Error(`signup_domains: ${error.message}`);
  return Number(data);
}

/** Is this address one we take no account from, and so send nothing to? Throws when the database does not say. */
export async function isRefusedEmail(email: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("refuse_disposable_signup", { event: { user: { email } } });
  if (error) throw new Error(`signup_domains: ${error.message}`);
  return isJsonObject(data as Json) && "error" in data;
}
