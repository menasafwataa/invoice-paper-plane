import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * **بنود الفواتير مش في قايمة الفواتير** (٢٠ ديسمبر ٢٠٢٦، مينا: «عايزين نقلل ده خالص»).
 *
 * القايمة الكبيرة (١٠٧٣٢ فاتورة) بتتنزّل رؤوس بس — ٦٧ ألف سطر بنود بيتحمّلوا في قايمتهم لوحدهم
 * (`invoice_items`) أو مع فاتورة واحدة وقت ما تتفتح. الحارس بيمنع رجوع البنود جوه القايمة، وبيتأكد
 * إن التفضية بتشيل القوايم الثقيلة كلها.
 */
const DATA = readFileSync(resolve(process.cwd(), "src/lib/data.ts"), "utf8");
const LAYOUT = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/route.tsx"), "utf8");

describe("تقسيم القوايم الثقيلة", () => {
  it("أعمدة تنزيل الفواتير من غير بنود", () => {
    const cols = DATA.slice(DATA.indexOf("export const INVOICE_DOWNLOAD_COLS"), DATA.indexOf("export const ITEM_DOWNLOAD_COLS"));
    expect(cols).not.toContain("invoice_items");
  });

  it("التفضية بتشيل البنود وكل فاتورة مفتوحة والقوايم المشتقة", () => {
    for (const key of ["invoice_items", "invoice", "returns_of", "party_invoices", "party_items", "product_stock"]) {
      expect(LAYOUT).toContain(`"${key}"`);
    }
  });
});
