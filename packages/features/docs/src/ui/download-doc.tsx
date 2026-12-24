"use client";

/**
 * Save `getMarkdown()`'s text as `<filename>.md` through the browser's own
 * download. The caller supplies `getMarkdown` (sync or async) so each surface
 * produces the file body its own way — e.g. the workspace fetches the latest
 * content per tab. The header's menu uses it.
 */
export async function downloadMarkdown(
  filename: string,
  getMarkdown: () => string | Promise<string>
): Promise<void> {
  const markdown = await getMarkdown();
  const blob = new Blob([markdown], {
    type: "text/markdown;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".md") ? filename : `${filename}.md`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
