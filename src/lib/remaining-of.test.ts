/**
 * «الباقي» على الفاتورة رقم واحد، في كل شاشة.
 *
 * كان بيتحسب في كل شاشة لوحدها: `invoices.tsx` بيقرّبه، و`invoice.$id.tsx` ما بيقرّبوش. فاتورة
 * إجماليها 100.1 ومدفوع 33.35 بتطلع 66.74999999999999 على شاشة و66.75 على التانية — وده بالظبط
 * نوع «الرقم اللي بيختلف بين شاشتين» اللي مينا بيوقف عنده.
 */
import { describe, expect, it } from "vitest";
import { remainingOf } from "./accounting";

describe("الباقي على الفاتورة", () => {
  it("بيقرّب لخانتين عشريتين مهما كانت الكسور", () => {
    expect(remainingOf({ total: 100.1, paid_amount: 33.35 })).toBe(66.75);
    expect(remainingOf({ total: 0.3, paid_amount: 0.1 })).toBe(0.2);
  });

  it("مدفوع أكتر من الإجمالي ⇒ صفر، مش سالب", () => {
    expect(remainingOf({ total: 100, paid_amount: 120 })).toBe(0);
  });

  it("حقول ناقصة أو نص ⇒ صفر بدل NaN", () => {
    expect(remainingOf({ total: 100, paid_amount: null as unknown as number })).toBe(100);
    expect(remainingOf({ total: null as unknown as number, paid_amount: null as unknown as number })).toBe(0);
  });

  it("فاتورة مدفوعة بالكامل ⇒ صفر", () => {
    expect(remainingOf({ total: 250, paid_amount: 250 })).toBe(0);
  });
});
