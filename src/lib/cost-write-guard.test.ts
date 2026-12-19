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
  it("آخر تعريف (أربع وسائط) لـ _write_invoice_items فيه تحديث cost_price لفواتير الشراء", () => {
    const dir = resolve(process.cwd(), "supabase/migrations");
    const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    // **الأربع وسائط هي الدالة الحقيقية.** نسخة الثلاث وسائط موجودة كـdelegate رفيع
    // (`SELECT public._write_invoice_items(..., NULL)`) فمش هي اللي بتكتب حاجة — ولو قِسنا عليها
    // كنا هنقول إن السطر اتشال وهو موجود.
    const definers = files.filter((f) =>
      /CREATE OR REPLACE FUNCTION public\._write_invoice_items\(p_inv uuid, p_type text, p_items jsonb, p_warehouse uuid/i.test(
        readFileSync(resolve(dir, f), "utf8"),
      ),
    );
    expect(definers.length).toBeGreaterThan(0);
    const newest = readFileSync(resolve(dir, definers[definers.length - 1]!), "utf8");
    // **الخصم داخل في التكلفة**: `v_price * (1 - v_disc/100) / v_factor`. الصيغة القديمة
    // (`v_price / v_factor`) كانت بتكتب ٥٠ للقطعة بدل ٤٥ على سطر بخصم ١٠٪ (١٨ ديسمبر ٢٠٢٦).
    // بين `v_price > 0` و`THEN` فيه شرط «مفيش فاتورة شراء أحدث» (حماية تعديل فاتورة قديمة)،
    // فالمسافة بينهم مش سطر واحد.
    expect(newest).toMatch(
      /cost_price = CASE WHEN p_type = 'purchase'[\s\S]{0,600}?round\(v_price \* \(1 - v_disc \/ 100\) \/ v_factor, 4\) ELSE cost_price END/,
    );
    // والنسخة اللي بعدها (لو موجودة) لازم تكون delegate، مش جسم قديم.
    const three = files.filter((f) =>
      /CREATE OR REPLACE FUNCTION public\._write_invoice_items\(p_inv uuid, p_type text, p_items jsonb\)\s*\n?RETURNS/i.test(
        readFileSync(resolve(dir, f), "utf8"),
      ),
    );
    // **آخر ملف** بس هو اللي بيسري: الملفات القديمة عرّفت الجسم القديم وده تاريخ، واللي بيمسك
    // القاعدة هو آخر تعريف. لو مفيش نسخة ثلاث وسائط خالص، مفيش حاجة تتأكد.
    if (three.length > 0) {
      const last = three[three.length - 1]!;
      const body = readFileSync(resolve(dir, last), "utf8");
      expect(body, last).toMatch(/SELECT public\._write_invoice_items\(p_inv, p_type, p_items, NULL\)/);
    }
  });
});
