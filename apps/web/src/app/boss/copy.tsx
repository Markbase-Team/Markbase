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
