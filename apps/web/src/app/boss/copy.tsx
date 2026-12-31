"use client";

import { useState } from "react";
import { copyText } from "@markbase/ui/clipboard";
import { reportBossAiOpened, reportBossPromptCopied } from "@/lib/boss-events";

/** A button in the badge's own style that copies `text` and says so on itself. `counts` names it in the reports, for a press that copies the prompt. */
export function Copy({ text, className, children, counts }: { text: string; className: string; children: string; counts?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={className}
      onClick={async () => {
        if (!(await copyText(text))) return;
        if (counts) reportBossPromptCopied(counts);
        setCopied(true);
        setTimeout(() => setCopied(false), 2500);
      }}
    >
      {copied ? "Copied" : children}
    </button>
  );
}

/** A link to an AI that also copies `text`, so that all that is left there is to paste. */
export function CopyAndOpen({ text, href, className, children, counts }: { text: string; href: string; className: string; children: string; counts?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
      // Not awaited: the copy starts in the press itself, and the link opens as any link does.
      onClick={() => {
        if (counts) reportBossAiOpened(counts);
        void copyText(text).then((ok) => {
          if (!ok) return;
          if (counts) reportBossPromptCopied(counts);
          setCopied(true);
          setTimeout(() => setCopied(false), 2500);
        });
      }}
    >
      {copied ? "Copied, now paste" : children}
    </a>
  );
}
