import { gaEvent, type GaParams } from "@markbase/shared/analytics/ga";

// The three steps of /boss in Google Analytics, in order. Each says what it was
// about in `content_id`, which GA reports on without being set up for it.

/** Someone copied the prompt; `from` is the button they pressed. */
export function reportBossPromptCopied(from: string): void {
  gaEvent("boss_prompt_copied", { content_id: from });
}

/** Someone went on to an AI from the page. */
export function reportBossAiOpened(ai: string): void {
  gaEvent("boss_ai_opened", { content_id: ai });
}

/** Someone opened the link their AI wrote: the server sends this one. */
export function bossBadgeMade(type: string): { name: string; params: GaParams } {
  return { name: "boss_badge_made", params: { content_id: type } };
}
