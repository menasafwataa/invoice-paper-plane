import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * حارس على قاعدة السيرفر: السطر اللي بيكتب سعر الشراء على الصنف من فاتورة الشراء ما يتمسحش.
 *
 * `_write_invoice_items` هو اللي بيكتب `products.cost_price` لفواتير الشراء. أي migration جاي يعيد
 * تعريف الدالة وينسى السطر ده بيرجّع العيب اللي مينا شافه (١٦ ديسمبر ٢٠٢٦) من غير ما حد ياخد باله:
 * الفاتورة تتحفظ والسعر على الصنف يفضل قديم. الاختبار بيقرا آخر تعريف في الـmigrations (اللي القاعدة
 * بتنتهي بيه) وبيتأكد إن السطر موجود.
 */

describe("حارس السيرفر: السطر اللي بيكتب التكلفة ما يتمسحش", () => {
  it("آخر تعريف لـ _write_invoice_items فيه تحديث cost_price لفواتير الشراء", () => {
    const dir = resolve(process.cwd(), "supabase/migrations");
    const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    const definers = files.filter((f) => /CREATE OR REPLACE FUNCTION public\._write_invoice_items\(/i.test(readFileSync(resolve(dir, f), "utf8")));
    expect(definers.length).toBeGreaterThan(0);
    const newest = readFileSync(resolve(dir, definers[definers.length - 1]!), "utf8");
    // الصيغة اتطوّرت: سعر الشراء بقى بيتخصم منه خصم السطر قبل ما يتحوّل لوحدة الصنف.
    // الحارس بيمسك نفس الحاجة: فاتورة الشراء بتكتب cost_price على الصنف.
    expect(newest).toMatch(/cost_price = CASE WHEN p_type = 'purchase' AND v_price > 0[\s\S]{0,900}?ELSE cost_price END/);
  });
});
