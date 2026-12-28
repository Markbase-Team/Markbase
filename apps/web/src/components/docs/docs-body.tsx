import type { ReactNode } from "react";
import { FileText } from "lucide-react";
import { CopyButton } from "@markbase/ui/copy-button";
import { docsDateLabel } from "@/lib/docs-cite";

// A docs page's content, under a row with the section it sits in, when it
// last changed, the page as markdown (a link, for a crawler or an agent) and
// "Copy for agents", which puts the whole page's markdown on the clipboard, to
// paste into an agent, an issue or another doc.
export function DocsBody({
  markdown,
  api,
  section,
  updated,
  markdownHref,
  children,
}: {
  markdown: string;
  /** On the API's pages: all of them as one text, to copy together. */
  api?: string;
  /** The sidebar section the page sits in, shown at the start of the row. */
  section: string;
  /** The day the page last changed (YYYY-MM-DD), or null when not dated. */
  updated: string | null;
  /** Where the page is served as markdown. */
  markdownHref: string;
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
        <a
          href={markdownHref}
          type="text/markdown"
          className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2 py-1 text-xs font-medium text-zinc-700 transition hover:border-zinc-900 hover:text-zinc-900"
        >
          <FileText className="size-3.5" /> Markdown
        </a>
        {api && <CopyButton text={api} label="Copy all API docs" />}
        <CopyButton text={markdown} label="Copy for agents" variant="accent" className="h-7 text-[0.8rem]" />
      </div>
      {children}
    </div>
  );
}
