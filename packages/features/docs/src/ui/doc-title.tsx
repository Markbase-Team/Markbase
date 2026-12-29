/** A document's title above its text, drawn like an h1 in it. When there is one to show: `titleAbove` (`@markbase/shared/docs`). */
export function DocTitle({ title }: { title: string }) {
  return <h1 className="doc-title">{title}</h1>;
}
