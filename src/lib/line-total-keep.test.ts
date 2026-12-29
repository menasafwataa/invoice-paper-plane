import { describe, expect, it } from "vitest";
import { lineTotal } from "./line-total";
import { lineChanged, linesForSave, linesUnchanged, subtotalForSave } from "./line-total-keep";

/**
 * **فتح فاتورة قديمة وحفظها ما يغيّرش رقم** (قرار الوالد، ٢٩ ديسمبر ٢٠٢٦).
 *
 * على نسخة مينا الحقيقية: ٨٩٥ سطر في ٥٨٠ فاتورة إجماليهم بيتغيّر بمجرد الحفظ (سعر متخزّن بأكتر من
 * خانتين)، و٦٤٦٧ فاتورة مستوردة إجماليها أكبر من مجموع سطورها. القاعدة: السطر اللي ما اتغيّرش
 * يحتفظ بإجماليه، ولو كل السطور زي ما هي الإجمالي الفرعي المخزّن هو اللي بيتحفظ.
 */
const recompute = (l: { qty?: unknown; price?: unknown; discount?: unknown }) =>
  lineTotal(Number(l.qty) || 0, Number(l.price) || 0, Number(l.discount) || 0);

describe("إجمالي السطر عند الحفظ", () => {
  it("سطر ما اتغيّرش: الإجمالي المخزّن يفضل زي ما هو (٤٥٥٫٠٠ مش ٤٥٤٫٩٨)", () => {
    const original = [{ id: "l1", qty: 6, price: 75.83333, discount: 0, total: 455 }];
    const saved = [{ id: "l1", qty: 6, price: 75.83333, discount: 0, total: 455 }];
    // إعادة الحساب لوحدها بتطلع ٤٥٤٫٩٨ — وده اللي كان بيتحفظ.
    expect(recompute(saved[0]!)).toBe(454.98);
    expect(linesForSave(saved, original, recompute)[0]!.total).toBe(455);
  });

  it("سطر اتغيّرت كميته: بيتعاد حسابه، وجيرانه بيفضلوا", () => {
    const original = [
      { id: "l1", qty: 6, price: 75.83333, discount: 0, total: 455 },
      { id: "l2", qty: 1, price: 100, discount: 0, total: 100 },
      { id: "l3", qty: 2, price: 50, discount: 0, total: 100 },
    ];
    const saved = [
      { id: "l1", qty: 6, price: 75.83333, discount: 0, total: 455 },
      { id: "l2", qty: 3, price: 100, discount: 0, total: 300 },
      { id: "l3", qty: 2, price: 50, discount: 0, total: 100 },
    ];
    const out = linesForSave(saved, original, recompute);
    expect(out.map((l) => l.total)).toEqual([455, 300, 100]);
    // التلاتة إجماليهم = المتوقع بالحرف.
    expect(out.reduce((s, l) => s + l.total, 0)).toBe(855);
  });

  it("تغيير الخصم بند واحد بيعيد حساب بنده بس", () => {
    const original = [
      { id: "l1", qty: 2, price: 100, discount: 0, total: 200 },
      { id: "l2", qty: 1, price: 50, discount: 0, total: 50 },
    ];
    const saved = [
      { id: "l1", qty: 2, price: 100, discount: 10, total: 180 },
      { id: "l2", qty: 1, price: 50, discount: 0, total: 50 },
    ];
    const out = linesForSave(saved, original, recompute);
    expect(out.map((l) => l.total)).toEqual([180, 50]);
  });

  it("فاتورة جديدة (مفيش أصل): كل السطور بتتحسب زي الأول", () => {
    const saved = [{ qty: 2, price: 33.335, discount: 0, total: 0 }];
    expect(linesForSave(saved, null, recompute)[0]!.total).toBe(recompute(saved[0]!));
  });
});

describe("الإجمالي الفرعي عند الحفظ", () => {
  const lines = [
    { id: "l1", qty: 1, price: 550, discount: 0, total: 550 },
    { id: "l2", qty: 4, price: 50, discount: 0, total: 200 },
  ];

  it("السطور زي ما هي: المخزّن هو اللي بيتحفظ (حتى لو مش مساوي مجموعها)", () => {
    expect(linesUnchanged(lines, lines)).toBe(true);
    expect(subtotalForSave(lines, lines, 36717.67)).toBe(36717.67);
  });

  it("سطر اتغيّر: الإجمالي من مجموع السطور", () => {
    const saved = [{ ...lines[0]!, qty: 2, total: 1100 }, lines[1]!];
    expect(lineChanged(saved[0]!, lines[0])).toBe(true);
    expect(subtotalForSave(saved, lines, 36717.67)).toBe(1300);
  });

  it("فاتورة جديدة: مجموع السطور", () => {
    expect(subtotalForSave(lines, null, null)).toBe(750);
  });
});
