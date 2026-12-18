import { describe, expect, it } from "vitest";
import { invoiceDiscountOf } from "./accounting";
import { readFileSync } from "node:fs";

describe("خصم الفاتورة: مبلغ أو نسبة", () => {
  it("المبلغ المخزّن هو الحقيقة — النسبة طريقة إدخال بس", () => {
    // نسبة ١٠٪ على ٢٥٠ = ٢٥، والمبلغ المخزّن ٢٥
    expect(invoiceDiscountOf({ discount: 25, discount_kind: "percent", discount_pct: 10, subtotal: 250 })).toBe(25);
  });

  it("صف قديم (مبلغ، مفيش نوع) بيتقرا زي الأول", () => {
    expect(invoiceDiscountOf({ discount: 40 })).toBe(40);
    expect(invoiceDiscountOf({ discount: 40, discount_kind: "amount", discount_pct: 0 })).toBe(40);
  });

  it("نسبة من غير مبلغ مخزّن (صف مستورد) بتتحسب من الإجمالي", () => {
    expect(invoiceDiscountOf({ discount: 0, discount_kind: "percent", discount_pct: 10, subtotal: 250 })).toBe(25);
    // ١٢٪ على ١٠٠ = ١٢ — التقريب للقرش
    expect(invoiceDiscountOf({ discount_kind: "percent", discount_pct: 12.5, subtotal: 100 })).toBe(12.5);
  });

  it("مفيش خصم = صفر، مش NaN", () => {
    expect(invoiceDiscountOf({})).toBe(0);
    expect(invoiceDiscountOf({ discount: null, discount_kind: null })).toBe(0);
    expect(invoiceDiscountOf({ discount_kind: "percent", discount_pct: null, subtotal: 100 })).toBe(0);
  });

  it("النسبة محصورة بين ٠ و١٠٠ — نسبة ١٥٠ ما تخلّيش الخصم أكبر من الفاتورة", () => {
    expect(invoiceDiscountOf({ discount_kind: "percent", discount_pct: 150, subtotal: 100 })).toBe(100);
  });
});

describe("الميجريشن", () => {
  const sql = readFileSync("supabase/migrations/20261218160000_invoice_discount_kind.sql", "utf8");

  it("الافتراضي مبلغ، والباك-فيل صفر", () => {
    expect(sql).toMatch(/SET DEFAULT 'amount'/);
    expect(sql).toMatch(/discount_pct SET DEFAULT 0/);
  });

  it("آمنة تتشغّل أكتر من مرة", () => {
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS/);
    expect(sql).toMatch(/pg_constraint WHERE conname/);
  });
});
