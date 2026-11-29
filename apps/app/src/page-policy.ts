// What a page's Content-Security-Policy cannot know when the page is built.
//
// The dashboard page may reach exactly one https origin: Supabase. Realtime
// rides a websocket once a channel has joined, but until then — the first
// keystrokes after a document opens, and every reconnect — a broadcast is
// posted to `/realtime/v1/api/broadcast` over HTTPS (crdt-supabase's sendOn),
// and a connect-src without that origin has the browser refuse it. The edit is
// still saved; it just does not reach the other windows live.
//
// Which origin that is, only the running app knows: the build is made once and
// the machine may be pointed at a self-hosted instance (SELF-HOSTING.md). So
// the page's policy leaves a slot, and the main process fills it as it serves
// the page, from the same resolution it uses for everything else.

/** The slot a page leaves in its policy for the Supabase origin. */
export const SUPABASE_ORIGIN_SLOT = "%SUPABASE_ORIGIN%";

/**
 * A page as it should be served: the slot replaced by the origin of
 * `supabaseUrl`. A URL that does not parse leaves the slot empty rather than
 * in place — the policy then allows no extra origin, which is the safe reading
 * of "we do not know where Supabase is".
 */
export function fillSupabaseOrigin(html: string, supabaseUrl: string): string {
  return html.replaceAll(SUPABASE_ORIGIN_SLOT, originOf(supabaseUrl));
}

function originOf(url: string): string {
  try {
    const { protocol, origin } = new URL(url);
    return protocol === "https:" || protocol === "http:" ? origin : "";
  } catch {
    return "";
  }
}
