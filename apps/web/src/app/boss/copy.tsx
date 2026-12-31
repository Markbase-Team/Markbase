"use client";

import { useState } from "react";
import { copyText } from "@markbase/ui/clipboard";

/** A button in the badge's own style that copies `text` and says so on itself. */
export function Copy({ text, className, children }: { text: string; className: string; children: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={className}
      onClick={async () => {
        if (!(await copyText(text))) return;
        setCopied(true);
        setTimeout(() => setCopied(false), 2500);
      }}
    >
      {copied ? "Copied" : children}
    </button>
  );
}

/** A link to an AI that also copies `text`, so that all that is left there is to paste. */
export function CopyAndOpen({ text, href, className, children }: { text: string; href: string; className: string; children: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
      // Not awaited: the copy starts in the press itself, and the link opens as any link does.
      onClick={() => {
        void copyText(text).then((ok) => {
          if (!ok) return;
          setCopied(true);
          setTimeout(() => setCopied(false), 2500);
        });
      }}
    >
      {copied ? "Copied, now paste" : children}
    </a>
  );
}
