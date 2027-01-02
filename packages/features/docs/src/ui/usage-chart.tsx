"use client";

import { API_CALLS_COUNTED_FROM, type MeUsage } from "@markbase/shared/account-keys";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@markbase/ui/tooltip";

// An account's API calls, a bar for each day. The days are UTC's, as they are
// counted.

const dayName = (day: string) => new Date(day).toLocaleDateString(undefined, { month: "long", day: "numeric", timeZone: "UTC" });

/** "1 call", "6,214 calls". */
export const callsLine = (calls: number): string => `${calls.toLocaleString()} ${calls === 1 ? "call" : "calls"}`;

/** Which days the numbers are of: the last 30, or those since counting began. */
export const usagePeriod = ({ days }: MeUsage): string =>
  days[0].day < API_CALLS_COUNTED_FROM ? `Since ${dayName(API_CALLS_COUNTED_FROM)}` : `Last ${days.length} days`;

/** The top of the scale: a round number no bar passes, whose half is whole. */
export function scaleTop(most: number): number {
  for (let unit = 1; ; unit *= 10) for (const step of [2, 4, 6, 10]) if (step * unit >= most) return step * unit;
}

const short = (n: number) => n.toLocaleString(undefined, { notation: "compact" });

export function UsageChart({ days }: Pick<MeUsage, "days">) {
  const top = scaleTop(Math.max(...days.map((d) => d.calls)));
  return (
    <figure className="relative">
      <div className="flex h-28 gap-2" aria-hidden>
        <div className="relative flex min-w-0 flex-1 border-b">
          <span className="absolute inset-x-0 top-0 border-t border-dashed" />
          <span className="absolute inset-x-0 top-1/2 border-t border-dashed" />
          <TooltipProvider>
            {days.map(({ day, calls }) => (
              <Tooltip key={day}>
                <TooltipTrigger asChild>
                  {/* The whole column answers the pointer, not only the bar. */}
                  <span className="group relative flex h-full flex-1 items-end justify-center px-px">
                    <span
                      data-testid="usage-bar"
                      className="w-full max-w-5 rounded-t bg-foreground/75 group-hover:bg-foreground"
                      style={{ height: `${(calls / top) * 100}%`, minHeight: calls ? 2 : 0 }}
                    />
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  {dayName(day)}: {callsLine(calls)}
                </TooltipContent>
              </Tooltip>
            ))}
          </TooltipProvider>
        </div>
        <div className="relative w-9 shrink-0 text-xs text-muted-foreground tabular-nums">
          <span className="absolute -top-2">{short(top)}</span>
          <span className="absolute top-1/2 -translate-y-1/2">{short(top / 2)}</span>
        </div>
      </div>
      <figcaption className="mt-1.5 flex justify-between pr-11 text-xs text-muted-foreground" aria-hidden>
        <span>{dayName(days[0].day)}</span>
        <span>Today (UTC)</span>
      </figcaption>
      {/* Hidden by a box around it, in the figure's own frame: a table is never
          smaller than its rows, and its thirty stood below the page, which then scrolled. */}
      <div className="sr-only">
        <table>
          <caption>API calls per day</caption>
          <tbody>
            {days.map(({ day, calls }) => (
              <tr key={day}>
                <th scope="row">{dayName(day)}</th>
                <td>{callsLine(calls)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
