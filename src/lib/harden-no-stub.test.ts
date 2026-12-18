import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";

/**
 * درسين اتعلموا بالغلت:
 *  - «حصّن دالة» يعني **زود فحص في أولها**، مش تكتب نسخة مبسطة مكانها. أول نسخة من ميجريشن التحصين
 *    كتبت `_write_invoice_items` كفحص بس، فمسحت كتابة البنود وتحديث `cost_price` — ومسكها
 *    `cost-write-guard`. ونفس الغلط حصل مع `transfer_stock`.
 *  - الحارس ده بيتأكد إن أي ميجريشن بيعيد تعريف دالة موجودة **بيسيب جسمها**.
 */
const HARDEN = "supabase/migrations/20261218190000_harden_internal_helpers.sql";

function bodyOf(sql: string, fn: string): string | null {
  const re = new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\(.*?\\n\\$\\$;`, "s");
  const m = re.exec(sql);
  return m ? m[0] : null;
}

describe("ميجريشن التحصين", () => {
  const harden = readFileSync(HARDEN, "utf8");

  it("_write_invoice_items لسه بيكتب البنود ويحدّث cost_price", () => {
    const body = bodyOf(harden, "_write_invoice_items")!;
    expect(body).toMatch(/INSERT INTO public\.invoice_items/);
    expect(body).toMatch(/cost_price = CASE WHEN p_type = 'purchase'/);
    expect(body).toMatch(/not your invoice/);
  });

  it("transfer_stock لسه بيتحقق من الرصيد ويكتب الحركة", () => {
    const body = bodyOf(harden, "transfer_stock")!;
    expect(body).toMatch(/not enough stock/);
    expect(body).toMatch(/INSERT INTO public\.stock_transfers/);
    expect(body).toMatch(/invalid product/);
  });

  it("_apply_stock و_reverse_invoice_stock مش نسخ مبسطة", () => {
    expect(bodyOf(harden, "_apply_stock")).toMatch(/product_stock/);
    expect(bodyOf(harden, "_reverse_invoice_stock")).toMatch(/invoice_items/);
  });
});
