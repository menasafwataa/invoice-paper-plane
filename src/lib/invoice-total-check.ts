/**
 * **إجمالي الفاتورة: قراءة ومقارنة، مش تصحيح** (٢٨ ديسمبر ٢٠٢٦).
 *
 * الرقم بيتحسب في تلات أماكن: شاشة الفاتورة، والطابور (`lineTotalOf`)، ودالة `save_invoice` في
 * القاعدة اللي بتعيد حساب `subtotal`/`discount`/`total` وتكتب رقمها. لو الاتنين اختلفوا، الجهاز
 * بيعرض رقم والمخزون فيه رقم تاني ومحدش بيدري.
 *
 * القاعدة اللي مينا طلبها: **ما نصلحش الرقم بصمت**. بنقرا اللي القاعدة كتبته، بنقارنه باللي
 * اتبعت، ولو فيه فرق بيتبلّغ عنه — الرقم على الشاشة يفضل اللي القاعدة شايلاه، والفرق يبقى خبر.
 */

import { logActivity } from "./activity-log";

export interface InvoiceTotals {
  subtotal?: unknown;
  discount?: unknown;
  extra_total?: unknown;
  total?: unknown;
}

export interface TotalMismatch {
  field: "subtotal" | "discount" | "total";
  sent: number;
  stored: number;
  difference: number;
}

const cents = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * فرق بين اللي اتبعت واللي اتحفظ. `null` يعني مطابق (أو الفرق أقل من قرش، وده تقريب مش خلاف).
 * `total` الأول في الترتيب: هو الرقم اللي العميل شايفه.
 */
export function invoiceTotalMismatch(
  sent: InvoiceTotals,
  stored: InvoiceTotals,
  tolerance = 0.01,
): TotalMismatch | null {
  const fields: Array<TotalMismatch["field"]> = ["total", "subtotal", "discount"];
  for (const field of fields) {
    const a = cents(num(sent[field]));
    const b = cents(num(stored[field]));
    const difference = cents(b - a);
    if (Math.abs(difference) >= tolerance) return { field, sent: a, stored: b, difference };
  }
  return null;
}

/** سطر واحد يوصف الفرق للي هيقراه في السجل أو على الشاشة. */
export function totalMismatchText(m: TotalMismatch): string {
  const name = m.field === "total" ? "الإجمالي" : m.field === "subtotal" ? "المجموع" : "الخصم";
  return `${name}: اتبعت ${m.sent} — القاعدة شايلة ${m.stored} (فرق ${m.difference})`;
}

/**
 * يسجّل الفرق في سجل النشاط ويرجّعه للشاشة تعرض توست. مطابق ⇒ `null` ومفيش أي كتابة.
 *
 * ما بيصلّحش رقم: الفاتورة اتحفظت برقم القاعدة، والسطر ده خبر عن الفرق — مش تغيير صامت.
 */
export function recordTotalMismatch(
  sent: InvoiceTotals,
  stored: InvoiceTotals & { id?: string | null; number?: string | null },
): TotalMismatch | null {
  const mismatch = invoiceTotalMismatch(sent, stored);
  if (!mismatch) return null;
  logActivity(
    "invoice",
    { id: stored.id ?? null, payload: { number: stored.number ?? null } },
    `إجمالي الفاتورة اختلف بعد الحفظ — ${totalMismatchText(mismatch)}`,
  );
  return mismatch;
}
