import type { ReactNode } from "react";
import { currencyOf, formatMoney } from "@/lib/format";

/**
 * A money figure and its unit, in one shape everywhere in the program.
 *
 * The unit is a label on the number, not a second number: it is set at 0.55 of the number's size,
 * lighter, and quieter (75% opacity), so «5,000 ج.م» reads as five thousand pounds instead of two
 * things competing for the eye. The pair never breaks across two lines, which is what pushed «ج.م»
 * under the figure in the inventory card.
 */
export function Money({
  value,
  settings,
  className,
  after,
}: {
  value: number | string | null | undefined;
  settings?: { currency?: string | null } | null | undefined;
  className?: string;
  /** Words that follow the money («لنا» / «علينا»), kept outside the no-break pair. */
  after?: ReactNode;
}) {
  // الصفر محايد: مفيش فلوس اتحركت، فمفيش رقم عريض أسود بيشد العين.
  const zero = Math.abs(Number(value) || 0) < 0.004;
  return (
    <span
      className={`inline-flex items-baseline whitespace-nowrap${zero ? " text-muted-foreground" : ""}${className ? ` ${className}` : ""}`}
    >
      <span>{formatMoney(value)}</span>{" "}
      <span className="text-[0.55em] font-normal opacity-75">{currencyOf(settings)}</span>
      {after ? <span className="ms-1 text-[0.7em] font-normal opacity-75">{after}</span> : null}
    </span>
  );
}
