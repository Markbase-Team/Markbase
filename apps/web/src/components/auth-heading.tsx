import type { ReactNode } from "react";
import Image from "next/image";

/** The top of every auth screen: the logo, a bold headline and a muted line under it. */
export function AuthHeading({ eyebrow, title, subtitle }: { eyebrow?: string; title: ReactNode; subtitle: ReactNode }) {
  return (
    <div className="mb-8 flex flex-col items-center text-center">
      <Image
        src="/markbase-logo.png"
        alt=""
        width={56}
        height={56}
        priority
        className="size-14 object-contain"
      />
      {eyebrow && <p className="mt-6 text-sm font-medium text-muted-foreground">{eyebrow}</p>}
      <h1 className={`${eyebrow ? "mt-2" : "mt-6"} text-2xl font-bold tracking-tight`}>{title}</h1>
      <p className="mt-1 text-2xl font-bold tracking-tight text-muted-foreground">{subtitle}</p>
    </div>
  );
}
