import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stripComments } from "@/test/strip-comments";

/**
 * قواعد زر الوحدة والاستيراد في `new-invoice.tsx` (١٩ ديسمبر ٢٠٢٦).
 *
 * المنطق ده جوه مكوّن مش دالة، فالتست بيقفل النص نفسه: أي رجوع للسلوك القديم (كتابة فوق سعر
 * المستخدم، أو جمع الكميات بوحدتين مختلفتين، أو رقمين لنفس الكمية) بيفشل هنا.
 */
const src = readFileSync(resolve(__dirname, "../routes/_authenticated/new-invoice.tsx"), "utf8");

describe("زر الوحدة: مفيش تعديل صامت على رقم كتبه المستخدم", () => {
  it("الضغط على الوحدة المفعّلة أصلًا مابيعملش حاجة", () => {
    expect(src).toContain("if (fromFactor === toFactor) return;");
  });

  it("تغيير الوحدة على سعر معدّل يدويًا بيسأل الأول", () => {
    expect(src).toContain("السعر اتعدّل بإيدك");
    expect(src).toContain("action: { label: t(\"غيّر السعر\"), onClick: apply }");
  });

  it("الكمية بتتحوّل بدالة واحدة بترفض التقريب", () => {
    expect(src).toContain("unitSwitchQty({ qty: Number(it.qty) || 0, fromFactor, toFactor })");
    expect(src).toContain("if (!moved.exact)");
    // مفيش تحويل كمية بالتقريب القديم في أي مكان.
    expect(src).not.toMatch(/Math\.round\(\(\(Number\(it\.qty\) \|\| 0\) \* from\)/);
  });
});

describe("استيراد أصناف من فاتورة قديمة", () => {
  it("الدمج بيفرّق بالوحدة: سطر قطعة وسطر كرتونة مابيتجمعوش", () => {
    expect(src).toContain("const sameUnit = (it: { unit_factor?: unknown }) =>");
    expect(src).toContain("next.find((it) => it.product_id === li.product_id && sameUnit(it))");
  });

  it("رقم واحد للكمية: مفيش round2 على الكمية والإجمالي من نفس القيمة", () => {
    expect(stripComments(src)).not.toContain("qty: round2(ex.qty + Number(li.qty))");
    expect(src).toContain("const qty = Math.round((Number(ex.qty) + Number(li.qty)) * 1000) / 1000;");
    expect(src).toContain("total: lineTotal(qty, ex.price, Number(ex.discount) || 0),");
  });
});
