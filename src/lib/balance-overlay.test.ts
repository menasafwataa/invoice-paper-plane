import { describe, expect, it } from "vitest";
import { paymentDeleteDelta, paymentUpdateDelta } from "./balance-overlay";

/**
 * **تعديل السند بيتحسب مرة واحدة** (٢٨ ديسمبر ٧٠٧٢): السند S-66693 لسامي عبد الله اتعدّل من ٧٬٥٨٣٫٧٣
 * لـ٤٬٠٢١٫٦٣ في الطابور. الرصيد المخزّن ١٢٤٬٤٦٢٫٣٦، والصح **١٢٣٬٣٧٨٫٠٠**.
 */
const stored = { party_type: "supplier", direction: "out", amount: 2_937.27 };
const patch = { amount: 4_021.63 };

describe("أثر تعديل السند على الرصيد", () => {
  it("الفرق = −١٬٠٨٤٫٣٦ ⇒ ١٢٤٬٤٦٢٫٣٦ − ١٬٠٨٤٫٣٦ = ١٢٣٬٣٧٨٫٠٠", () => {
    const delta = paymentUpdateDelta(stored, patch);
    expect(Math.round(delta * 100) / 100).toBe(-1_084.36);
    expect(Math.round((124_462.36 + delta) * 100) / 100).toBe(123_378);
  });

  it("مش الرصيد القديم ومش محسوب مرتين", () => {
    const once = 124_462.36 + paymentUpdateDelta(stored, patch);
    expect(once).not.toBe(124_462.36); // التعديل ما اتنسيش
    expect(once).not.toBe(122_293.72); // وما اتحسبش مرتين
    expect(Math.round(once * 100) / 100).toBe(123_378);
  });

  it("تعديل من غير تغيير في المبلغ = صفر (مفيش حركة)", () => {
    expect(paymentUpdateDelta(stored, { amount: 2_937.27 })).toBe(0);
  });

  it("حذف سند بيرجّع أثره (السالب)", () => {
    // السند صرف لمورد: أثره −٢٬٩٣٧٫٢٧، فحذفه +٢٬٩٣٧٫٢٧.
    expect(Math.round(paymentDeleteDelta(stored) * 100) / 100).toBe(2_937.27);
  });
});
