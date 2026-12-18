import { describe, expect, it } from "vitest";
import { cairoStamp } from "./cairo-time";
import { invoiceHtml } from "./share";
import type { Invoice, InvoiceItem } from "./types";

/**
 * تاريخ الورق لازم يكون يوم القاهرة، مش يوم الموبايل.
 *
 * الورقة كانت بتبني التاريخ من توقيت الجهاز (`getFullYear/getMonth/getDate`). موبايل بتوقيت تاني
 * (أو ساعته غلط) بيطبع يوم غير اليوم اللي الفاتورة بتتحسب عليه في التقارير والكشف — نفس السبب اللي
 * خلى كل أرقام البرنامج تتأرّخ بالقاهرة من الأول.
 *
 * المثال: ٢٠٢٦-١٢-١١ الساعة ٢٢:٣٠ UTC = ١٢ ديسمبر ٠٠:٣٠ بالقاهرة.
 */
const inv = {
  id: "A1",
  created_at: "2026-12-11T22:30:00.000Z",
  number: "A1",
  invoice_type: "credit_sale",
  party_id: "c1",
  party_name: "عميل أ",
  subtotal: 100,
  discount: 0,
  extra_charges: [],
  extra_total: 0,
  total: 100,
  paid_amount: 0,
  paid_parts: null,
  notes: null,
  stock_applied: true,
  ref_invoice_id: null,
  warehouse_id: null,
  branch_id: null,
} as unknown as Invoice;

const items = [{ product_name: "صنف", qty: 1, price: 100, total: 100, unit: "قطعة", discount: 0 }] as unknown as InvoiceItem[];
const settings = { store_name: "شركة", currency: "ج.م", phone: null, address: null, invoice_footer: null } as never;

describe("تاريخ الورق بيوم القاهرة", () => {
  it("cairoStamp بيحوّل نفس اللحظة ليوم القاهرة", () => {
    expect(cairoStamp("2026-12-11T22:30:00.000Z")).toBe("2026-12-12 00:30");
    expect(cairoStamp("2026-12-11T20:00:00.000Z")).toBe("2026-12-11 22:00");
  });

  it("الفاتورة المطبوعة بتحمل ١٢/١٢ مش ١١/١٢", () => {
    // الورق بيطبع التاريخ بصيغة اليوم/الشهر/السنة بالقاهرة (`formatDate`, مثبّت على Africa/Cairo).
    // التست كان بيدوّر على الصيغة القديمة `2026-12-12` وبقى فاشل بعد ما الصيغة اتغيّرت، وهو بيدوّر
    // على نفس الحاجة: يوم القاهرة (١٢) مش يوم UTC (١١).
    const html = invoiceHtml(inv, items, settings, undefined, "a4");
    expect(html).toContain("12/12/2026");
    expect(html).not.toContain("11/12/2026");
  });
});
