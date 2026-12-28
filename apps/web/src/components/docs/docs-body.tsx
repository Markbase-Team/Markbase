import type { ReactNode } from "react";
import { CopyButton } from "@markbase/ui/copy-button";
import { docsDateLabel } from "@/lib/docs-cite";

// A docs page's content, under a row with the section it sits in, when it
// last changed, and "Copy for agents", which puts the whole page's markdown on
// the clipboard, to paste into an agent, an issue or another doc. A crawler
// finds the page as markdown through its metadata.
export function DocsBody({
  markdown,
  section,
  updated,
  children,
}: {
  markdown: string;
  /** The sidebar section the page sits in, shown at the start of the row. */
  section: string;
  /** The day the page last changed (YYYY-MM-DD), or null when not dated. */
  updated: string | null;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <div className="mr-auto flex items-center gap-2">
          <div className="rounded-full bg-primary px-2.5 py-0.5 text-xs font-semibold text-primary-foreground">{section}</div>
          {updated && (
            <span className="text-xs text-zinc-500">
              Updated <time dateTime={updated}>{docsDateLabel(updated)}</time>
            </span>
          )}
        </div>
        <CopyButton text={markdown} label="Copy for agents" variant="accent" className="h-7 text-[0.8rem]" />
      </div>
      {children}
    </div>
  );
}
