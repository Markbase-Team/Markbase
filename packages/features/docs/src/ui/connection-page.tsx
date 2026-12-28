import type { ReactNode } from "react";

// The shape the Connections, Webhooks and Developer tabs share, and the list of
// the first two: what can be connected, what is connected at the top.

export function ConnectionPage({ title, action, children }: { title: string; /** What stands across from the title. */ action?: ReactNode; children: ReactNode }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-8 py-8">
      <div className="max-w-3xl">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-2xl font-semibold tracking-tight">{title}</h2>
          {action}
        </div>
        {children}
      </div>
    </div>
  );
}

export function ConnectionList({ title, scope, children }: { title: string; scope: string; children: ReactNode }) {
  return (
    <section className="mt-8">
      <h3 className="flex items-baseline gap-2 text-base font-semibold">
        {title}
        <span className="text-sm font-normal text-muted-foreground">{scope}</span>
      </h3>
      <ul className="mt-2 grid gap-x-10 sm:grid-cols-2">{children}</ul>
    </section>
  );
}

/** Connected first, in the order given. */
export function connectedFirst<T>(items: readonly T[], isConnected: (item: T) => boolean): T[] {
  return [...items.filter(isConnected), ...items.filter((i) => !isConnected(i))];
}
