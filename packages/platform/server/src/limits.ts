import { DEFAULT_APP_URL } from "@markbase/shared/instance";
import { FREE_LIMITS, requestsRefusal, type LimitRefusal } from "@markbase/shared/limits";
import { isAppKeyName, type ApiKey } from "./api-keys";
import { flagsFor } from "./flags";
import { instanceUrlOf } from "./instance-url";
import { supabase } from "./supabase";

// The server's half of the free limits that every feature shares: whether they
// hold here, whether they are lifted for an account, and how many requests a
// key has made this minute. What an account holds is the documents feature's
// (free-limits.ts in packages/features/docs/src/server). The numbers and the
// sentences are in @markbase/shared/limits.

/** Do the free limits hold on this instance? Only on the hosted one: whoever runs their own decides what it holds. */
export function limitsHold(headers: Pick<Headers, "get">): boolean {
  return instanceUrlOf(headers) === DEFAULT_APP_URL;
}

/** Are they lifted for this account? Asked only once a limit is reached, so that nobody else waits for it. */
export async function limitsLifted(userId: string): Promise<boolean> {
  return (await flagsFor(userId)).includes("higher-limits");
}

/** Keys remembered before the ones of a past minute are dropped. */
const MANY_KEYS = 10_000;

/** One key's requests of a minute: counted here, and in the count all servers share (public.api_key_requests). */
interface Minute {
  minute: number;
  /** Requests let through here. */
  here: number;
  /** How many of those the shared count has. */
  reported: number;
  /** Requests the shared count has from other processes. */
  elsewhere: number;
  /** Known for a key that reached its limit: whether its owner's limits are lifted. */
  lifted?: boolean;
}

const minutes = new Map<string, Minute>();

/** The key's count for this minute, begun again when a new one starts. */
function minuteOf(id: string, minute: number): Minute {
  const known = minutes.get(id);
  if (known?.minute === minute) return known;
  if (minutes.size >= MANY_KEYS) for (const [key, m] of minutes) if (m.minute < minute) minutes.delete(key);
  const fresh: Minute = { minute, here: 0, reported: 0, elsewhere: 0 };
  minutes.set(id, fresh);
  return fresh;
}

/**
 * Count one request of an API key. The refusal when it is one too many this
 * minute, with the seconds until the next; null when it may go on.
 *
 * A key of one of our own apps has the higher limit, except for its MCP calls:
 * those are an agent's, and counted apart so that the folder sync beside them
 * does not use them up. A database that does not answer stops nobody.
 *
 * `later` runs work after the response: every request let through is added to
 * the shared count there, so nobody waits for it, and a key whose requests
 * land on several servers can go over only by those still under way. Those
 * that arrive together are added together. They are counted on every instance
 * and refused only where the limits hold.
 */
export async function countKeyRequest(
  headers: Pick<Headers, "get">,
  key: Pick<ApiKey, "id" | "name">,
  ownerId: string,
  later: (work: () => Promise<void>) => void,
  now = Date.now()
): Promise<{ refusal: LimitRefusal; retryAfter: number } | null> {
  const app = isAppKeyName(key.name) && headers.get("x-mcp-request") !== "1";
  const kind = app ? "app" : "api";
  const limit = app ? FREE_LIMITS.appRequestsPerMinute : FREE_LIMITS.requestsPerMinute;
  const m = minuteOf(`${key.id} ${kind}`, Math.floor(now / 60_000));

  if (m.here + m.elsewhere >= limit && limitsHold(headers)) {
    m.lifted ??= await limitsLifted(ownerId);
    if (!m.lifted) {
      const retryAfter = Math.ceil(((m.minute + 1) * 60_000 - now) / 1000);
      return { refusal: requestsRefusal(limit, retryAfter), retryAfter };
    }
  }
  m.here++;
  later(async () => {
    const n = m.here - m.reported;
    if (n === 0) return;
    // Before the answer, so that requests arriving meanwhile do not report the same ones.
    m.reported += n;
    const { data, error } = await supabase.rpc("count_key_requests", { key: key.id, what: kind, this_minute: m.minute, n });
    if (error) {
      m.reported -= n;
      console.error("[limits] count_key_requests:", error.message);
    } else {
      m.elsewhere = Math.max(m.elsewhere, (data as number) - m.reported);
    }
  });
  return null;
}
