import { Check, Minus } from "lucide-react";
import type { planComparison, PricingPlan } from "@markbase/shared/pricing";

/** The plans against each other, a row for each thing. On a phone it scrolls sideways inside its own box. */
export function PlanTable({ plans, rows }: { plans: PricingPlan[]; rows: ReturnType<typeof planComparison> }) {
  return (
    <div className="w-full overflow-x-auto">
      <table className="w-full min-w-3xl table-fixed text-left text-sm">
        <thead>
          <tr className="border-b border-zinc-200">
            <td className="w-[28%]" />
            {plans.map((plan) => (
              <th key={plan.name} scope="col" className="px-3 pb-4 text-base font-semibold">
                {plan.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ label, cells }) => (
            <tr key={label} className="border-b border-zinc-100">
              <th scope="row" className="py-3.5 pr-3 font-normal text-zinc-600">
                {label}
              </th>
              {cells.map((cell, i) => (
                <td key={plans[i].name} className="px-3 py-3.5">
                  {typeof cell === "string" ? cell : cell ? <Check className="size-4" aria-label="Yes" /> : <Minus className="size-4 text-zinc-300" aria-label="No" />}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
