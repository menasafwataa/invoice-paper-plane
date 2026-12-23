import { describe, expect, it } from "vitest";
import { validateBundle } from "./imported-lines";
import type { Invoice, InvoiceItem } from "./types";

/**
 * **التحقق قبل الكتابة، مش بعدها** (٢٤ ديسمبر ٢٠٢٦): بنود الفواتير المستوردة بتتكتب بس لو مجموعها
 * يساوي `subtotal` الفاتورة بالقرش. فاتورة مش مطابقة أو مش موجودة على الجهاز ما تتكتبش، وبتترجع في
 * قايمة الأخطاء بدل ما تتكتب بالسكوت.
 */
const inv = (id: string, subtotal: number) => ({ id, subtotal, total: subtotal, invoice_type: "cash_sale", party_id: "c1" }) as unknown as Invoice;
const line = (invoice_id: string, total: number) => ({ id: `l-${invoice_id}-${total}`, invoice_id, product_id: "p1", product_name: "صنف", qty: 1, price: total, total, discount: 0, unit: "قطعة", unit_factor: 1 }) as unknown as InvoiceItem;

describe("تعبئة بنود الفواتير المستوردة", () => {
  it("بتقبل الفاتورة اللي مجموع بنودها = subtotal بالقرش", () => {
    const { ok, skipped } = validateBundle([line("i1", 30), line("i1", 15)], [inv("i1", 45)]);
    expect(skipped).toHaveLength(0);
    expect(ok.get("i1")).toHaveLength(2);
  });

  it("بترفض الفاتورة اللي مجموعها مختلف، وبتقول الفرق", () => {
    const { ok, skipped } = validateBundle([line("i1", 30)], [inv("i1", 45)]);
    expect(ok.size).toBe(0);
    expect(skipped).toHaveLength(1);
    expect(skipped[0]).toMatchObject({ invoice: "i1", why: "sum-mismatch", expected: 45, got: 30 });
  });

  it("بترفض فاتورة مش على الجهاز", () => {
    const { ok, skipped } = validateBundle([line("ghost", 10)], []);
    expect(ok.size).toBe(0);
    expect(skipped[0]?.why).toBe("not-on-device");
  });

  it("فرق القرش الواحد مش بيفشل الفاتورة", () => {
    const { ok } = validateBundle([line("i1", 44.999)], [inv("i1", 45)]);
    expect(ok.size).toBe(1);
  });
});
