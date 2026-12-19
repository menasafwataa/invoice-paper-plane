import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ITEM_DOWNLOAD_COLS } from "./data";

const SCREEN = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/invoice.$id.tsx"), "utf8");

describe("بند الفاتورة في التنزيل", () => {
  it("الأعمدة اللي الشاشة والطبع والحساب بيقروها بس", () => {
    const cols = ITEM_DOWNLOAD_COLS.split(",").map((c) => c.trim());
    // `unit_factor` بيلزم: الحساب بيضرب الكمية في معاملها (ربح البند، تكلفته، حركة المخزون) —
    // `accounting.ts:734/867/969`. شيله من التنزيل كان بيخلي كرتونة تتحسب قطعة.
    for (const keep of ["invoice_id", "product_id", "product_name", "qty", "price", "total", "unit", "unit_factor", "unit_cost", "promo_discount"]) {
      expect(cols).toContain(keep);
    }
    for (const drop of ["promo_id", "promo_kind", "created_at", "company_id"]) {
      expect(cols).not.toContain(drop);
    }
  });
});

describe("فاتورة أقدم من نافذة البنود", () => {
  it("بتفتح براسها وأرقامها من صفها على الجهاز، مش شاشة فاضية", () => {
    expect(SCREEN).toContain("const header = (qc.getQueryData<Invoice[]>(invoicesQuery().queryKey) ?? []).find((i) => i.id === id);");
    expect(SCREEN).toContain('t("الإجمالي:")');
    expect(SCREEN).toContain('t("المدفوع:")');
    expect(SCREEN).toContain('t("الباقي:")');
    expect(SCREEN).toContain('t("البنود مش على الموبايل — نزّلها مرة واحدة والنت شغال.")');
    // The line that turns the screen into a dead end is gone.
    expect(SCREEN).toContain('t("نزّل بنود الفاتورة دي")');
  });
});
