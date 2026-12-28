import { Fragment } from "react";
import { PRICING_URL } from "@markbase/shared/limits";

// A sentence about a free limit (@markbase/shared/limits), with the address of
// the pricing page as a link. The server writes one sentence for every surface,
// so the address arrives inside it as text. It opens beside the app: a new tab,
// or from the desktop app the browser.
export function LimitText({ children }: { children: string }) {
  return children.split(PRICING_URL).map((text, i) => (
    <Fragment key={i}>
      {i > 0 && (
        <a href={PRICING_URL} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">
          {PRICING_URL.replace("https://", "")}
        </a>
      )}
      {text}
    </Fragment>
  ));
}
