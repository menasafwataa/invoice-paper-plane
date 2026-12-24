import type { Product } from "./types";

/**
 * **الرصيد من مصدر واحد: أساس + الحركات المسجّلة على الجهاز** (٢٤ ديسمبر ٢٠٢٦).
 *
 * قاعدة مينا: «رصيد المخزون = مجموع الحركات المسجلة». ولأن أصناف التليفون الحالية مالهاش حركات
 * مسجّلة، الأساس بيتحدد كده:
 * - الصنف اللي ليه **حركة افتتاحية** مسجّلة → الأساس هو كمية الحركة الافتتاحية.
 * - الصنف اللي مالهاش (كل الأصناف القديمة) → الأساس هو **الكمية المخزّنة** نفسها، وما بيتكتبش
 *   ولا بيتغيّر أي رقم قديم.
 * بعد الأساس، كل حركة مسجّلة على الجهاز (بيع/شراء/مرتجع/جرد) بتتطبق **مرة واحدة**.
 */
export type StockMoveKind = "opening" | "invoice" | "count" | "manual" | "import";

export interface StockMove {
  productId: string;
  kind: StockMoveKind;
  /** التغيّر بالوحدة الأساسية: موجب داخل، سالب خارج. الحركة الافتتاحية `after` بتتقرا كأساس. */
  delta?: number;
  /** الكمية بعد الحركة — للحركة الافتتاحية دي الأساس. */
  after?: number;
  at?: string | number | null;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** الأساس: الحركة الافتتاحية لو موجودة، وإلا الكمية المخزّنة زي ما هي. */
export function stockBase(product: Pick<Product, "qty">, moves: StockMove[] = []): number {
  const opening = moves.filter((m) => m.kind === "opening").sort((a, b) => Number(a.at ?? 0) - Number(b.at ?? 0)).pop();
  if (opening && Number.isFinite(Number(opening.after))) return round3(Number(opening.after));
  return round3(Number(product.qty) || 0);
}

/** الرصيد المعروض: الأساس + كل الحركات اللي بعده (الحركة الافتتاحية نفسها مش بتتعدّ تاني). */
export function stockOnHand(product: Pick<Product, "qty">, moves: StockMove[] = []): number {
  const base = stockBase(product, moves);
  const rest = moves.filter((m) => m.kind !== "opening");
  const total = rest.reduce((sum, m) => sum + (Number(m.delta) || 0), 0);
  return round3(base + total);
}
