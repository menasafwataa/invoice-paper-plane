import type { PaidPart } from "@/lib/types";

/** A row being typed on the invoice screen: the amount, the method, and a reference when it has one. */
export interface DraftPart {
  amount: number;
  method: string;
  reference?: string;
}

/** What the parts add up to, before anything is capped or saved. */
export const partsTotal = (parts: Array<{ amount: number }> | null | undefined): number =>
  Math.round((parts ?? []).reduce((sum, p) => sum + (Number(p.amount) || 0), 0) * 100) / 100;

/**
 * The breakdown to store on an invoice.
 *
 * Empty rows are dropped and a paid amount of zero has no parts at all. When nothing was split, the
 * single method the screen already knows becomes the one part, so every invoice from now on carries
 * its method instead of writing «طريقة التحصيل: …» into the notes.
 */
export function normalizePaidParts(
  parts: DraftPart[] | null | undefined,
  paidNow: number,
  single?: { method: string; amount: number } | null,
): PaidPart[] | null {
  if (!(Number(paidNow) > 0)) return null;
  const rows = (parts ?? [])
    .filter((p) => Number(p.amount) > 0)
    .map((p) => ({ method: p.method, amount: Number(p.amount), reference: p.reference?.trim() || null }));
  if (rows.length) return rows;
  return single && Number(single.amount) > 0 ? [{ method: single.method, amount: Number(single.amount), reference: null }] : null;
}

/**
 * What an old invoice shows when it has no breakdown: it was paid with the invoice and the method
 * was never recorded. Reading this never invents a method.
 */
export const paidWithoutMethodLabel = "مدفوع مع الفاتورة";
