import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { unitSwitchLine } from "./unit-switch";

/**
 * **تبديل الوحدة في سطر مرتجع ما بيغيّرش قيمة السطر** (١٩ ديسمبر ٢٠٢٦).
 *
 * مقيس على المعالج الفعلي: أصل ١٢ قطعة × ٥٠ = ٦٠٠، وكارت الصنف سعر الكرتونة ٧٢٠. في سطر مرتجع،
 * دوسة «كرتونة (١٢)» كانت بتحوّل الكمية لـ١ وتسيب السعر ٧٢٠ ← **١ × ٧٢٠ = ٧٢٠**: نفس الكمية ونفس
 * الأصل، و١٢٠ ج على العميل. القاعدة الصح موجودة في `unitSwitchPrice` من زمان، بس الشاشة كانت
 * بتنادي `unitSwitchQty` بس ومش بتنادي دالة السعر أصلًا.
 *
 * الحارس ده بيقيس `unitSwitchLine` — نفس الدالة اللي `applyUnit` في `new-invoice.tsx` بتناديها في
 * الاتجاهين — مش الدالة المساعدة لوحدها.
 */
const LINE = { qty: 12, price: 50, unitCost: 45, fromFactor: 1, toFactor: 12, isReturn: true, isPurchase: false, basePrice: 50, cartonPrice: 720 };
const total = (r: { qty: number; price: number }) => Math.round(r.qty * r.price * 100) / 100;

describe("مرتجع: تبديل الوحدة بيحافظ على قيمة السطر", () => {
  it("١٢ قطعة × ٥٠ = ٦٠٠ ← كرتونة: ١ × ٦٠٠ = ٦٠٠ (مش ٧٢٠)", () => {
    const out = unitSwitchLine(LINE);
    expect(out.qty).toBe(1);
    expect(out.price).toBe(600);
    expect(total(out)).toBe(600);
    // ونفس السطر من غير علامة المرتجع = السلوك القديم اللي كان بيطلع ٧٢٠ (سعر الكارت).
    expect(unitSwitchLine({ ...LINE, isReturn: false }).price).toBe(720);
  });

  it("كرتونة ١ × ٦٠٠ ← قطع: ١٢ × ٥٠ = ٦٠٠", () => {
    const out = unitSwitchLine({ ...LINE, qty: 1, price: 600, fromFactor: 12, toFactor: 1 });
    expect(out.qty).toBe(12);
    expect(out.price).toBe(50);
    expect(total(out)).toBe(600);
  });

  it("التكلفة المجمّدة بتتحوّل مع الوحدة (مرتجع كرتونة كامل)", () => {
    const out = unitSwitchLine({ ...LINE, unitCost: 45, fromFactor: 1, toFactor: 12 });
    expect(out.unitCost).toBe(540);
  });
});

describe("اللي شغال ما اتكسرش (متحقق على 2d026ed)", () => {
  it("سعر يدوي ٨٠ لسطر ٢ قطعة: ٢÷١٢ مش بتتقسم ⇒ السطر ما بيتحولش", () => {
    const out = unitSwitchLine({ qty: 2, price: 80, unitCost: 0, fromFactor: 1, toFactor: 12, isReturn: false, isPurchase: false, basePrice: 95, cartonPrice: 1140 });
    expect(out.exact).toBe(false);
  });

  it("٢ قطعة × ٩٥ = ١٩٠٫٣٨ مرفوضة (١٩٠٫٣٨ ≠ ١٩٠)", () => {
    const out = unitSwitchLine({ qty: 2, price: 95, unitCost: 0, fromFactor: 1, toFactor: 12, isReturn: false, isPurchase: false, basePrice: 95, cartonPrice: 1140 });
    expect(out.exact).toBe(false);
    // لو اتحوّلت بالتقريب، الرقم اللي كان هيطلع على الشاشة
    expect(Math.round(out.qty * out.price * 100) / 100).not.toBe(190);
  });

  it("بيع: ١٢ قطعة × ٩٥ ← كرتونة ← رجوع = ١١٤٠ زي ما هو", () => {
    const toCarton = unitSwitchLine({ qty: 12, price: 95, unitCost: 0, fromFactor: 1, toFactor: 12, isReturn: false, isPurchase: false, basePrice: 95, cartonPrice: 1140 });
    expect(total(toCarton)).toBe(1140);
    const back = unitSwitchLine({ qty: toCarton.qty, price: toCarton.price, unitCost: 0, fromFactor: 12, toFactor: 1, isReturn: false, isPurchase: false, basePrice: 95, cartonPrice: 1140 });
    expect(total(back)).toBe(1140);
  });
});

describe("الشاشة بتستخدم نفس الدالة", () => {
  const SRC = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");
  it("applyUnit بتنادي unitSwitchLine في الاتجاهين", () => {
    const calls = SRC.match(/unitSwitchLine\(\{/g) ?? [];
    expect(calls.length).toBeGreaterThanOrEqual(2);
  });
});
