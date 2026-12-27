"use client";

import { FIRST_PROMPT } from "@markbase/shared/connect-links";
import { copyText } from "@markbase/ui/clipboard";

/**
 * The authorize page's Connect button. The approval goes straight on to the
 * AI app's site, so this page is the last of ours the person sees: it copies
 * the first prompt, so it is ready to paste once they are back in their
 * agent. The server reports connect_agent once the key is made.
 */
export function ConnectButton() {
  return (
    <button
      type="submit"
      name="decision"
      value="allow"
      onClick={() => void copyText(FIRST_PROMPT, { failed: null })}
      className="mt-6 w-full rounded-lg bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition hover:brightness-95 active:scale-[0.98]"
    >
      Connect
    </button>
  );
}
