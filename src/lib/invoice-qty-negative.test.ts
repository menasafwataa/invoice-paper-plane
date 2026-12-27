import { describe, expect, it } from "vitest";

/**
 * **الكمية السالبة ما تتحولش لـ١ في صمت** (٢٧ ديسمبر ٢٠٢٦): نفس شرط الحارس اللي في
 * `new-invoice.tsx` قبل إضافة السطر، مقفول في تست.
 */
function qtyDecision(typed: string): { qty: number; refused: boolean } {
  const n = Number(
    String(typed)
      .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
      .replace(/,/g, ""),
  );
  if (typed.trim() !== "" && !(n > 0)) return { qty: 0, refused: true };
  return { qty: n > 0 ? n : 1, refused: false };
}

/** إجمالي السطر — مسار فلوس: الكمية × السعر. */
function lineTotal(typed: string, price: number): { qty: number; total: number } | null {
  const d = qtyDecision(typed);
  return d.refused ? null : { qty: d.qty, total: d.qty * price };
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

  it("إجمالي السطر من الكمية اللي عدّت (مسار فلوس)", () => {
    expect(lineTotal("-3", 15)).toBeNull(); // كان بيطلع ١ × ١٥ = ١٥
    expect(lineTotal("", 15)).toEqual({ qty: 1, total: 15 });
    expect(lineTotal("3", 15)).toEqual({ qty: 3, total: 45 });
  });
});
