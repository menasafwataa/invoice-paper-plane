import { describe, expect, it } from "vitest";

/**
 * **الكمية السالبة ما تتحولش لـ١ في صمت** (٢٧ ديسمبر ٢٠٢٦): الحارس اللي في `new-invoice.tsx` قبل
 * إضافة السطر. الدالة هنا نسخة من الشرط بالحرف عشان تتقفل في تست.
 */
function qtyDecision(typed: string): { qty: number; refused: boolean } {
  const n = Number(String(typed).replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/,/g, ""));
  if (typed.trim() !== "" && !(n > 0)) return { qty: 0, refused: true };
  return { qty: n > 0 ? n : 1, refused: false };
}

describe("كمية السطر", () => {
  it("السالبة بتترفض برسالة، مش تتحول لـ١", () => {
    expect(qtyDecision("-3")).toEqual({ qty: 0, refused: true });
    expect(qtyDecision("-10")).toEqual({ qty: 0, refused: true });
  });
  it("الصفر المكتوب بيترفض", () => {
    expect(qtyDecision("0")).toEqual({ qty: 0, refused: true });
  });
  it("الموجبة بتعدي زي ما هي", () => {
    expect(qtyDecision("3")).toEqual({ qty: 3, refused: false });
    expect(qtyDecision("2.5")).toEqual({ qty: 2.5, refused: false });
  });
  it("الخانة الفاضية بتفضل ١ زي الأول", () => {
    expect(qtyDecision("")).toEqual({ qty: 1, refused: false });
  });
}
  it("إجمالي السطر بيتحسب من الكمية اللي عدّت (مسار فلوس)", () => {
    const line = (typed: string, price: number) => {
      const d = qtyDecision(typed);
      return d.refused ? null : { qty: d.qty, total: d.qty * price };
    };
    expect(line("-3", 15)).toBeNull();          // كان بيطلع 1 × 15 = 15
    expect(line("", 15)).toEqual({ qty: 1, total: 15 });
    expect(line("3", 15)).toEqual({ qty: 3, total: 45 });
  });
});
